import { Circle, Style, Text, Icon, RegularShape } from "ol/style";
import { Fill } from "ol/style";
import { Stroke } from "ol/style";
import { asArray } from "ol/color";
import FillPattern from "ol-ext/style/FillPattern";
import FontSymbol from "ol-ext/style/FontSymbol";
import { LineString, MultiLineString } from "ol/geom";
import { CollabStylePresets } from "./CollabStylePresets";
function getValueByPath(source, path) {
    const keys = path.split('.');
    let current = source;
    for (const key of keys) {
        if (!current || typeof current !== 'object') {
            return undefined;
        }
        current = current[key];
    }
    return current;
}
function areValuesEqual(a, b) {
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length)
            return false;
        for (let index = 0; index < a.length; index++) {
            if (!areValuesEqual(a[index], b[index])) {
                return false;
            }
        }
        return true;
    }
    return a === b;
}
function evaluateMongoOperator(operator, actualValue, expectedValue, allOperators) {
    switch (operator) {
        case '$eq':
            return areValuesEqual(actualValue, expectedValue);
        case '$ne':
            return !areValuesEqual(actualValue, expectedValue);
        case '$gt':
            return Number(actualValue) > Number(expectedValue);
        case '$gte':
            return Number(actualValue) >= Number(expectedValue);
        case '$lt':
            return Number(actualValue) < Number(expectedValue);
        case '$lte':
            return Number(actualValue) <= Number(expectedValue);
        case '$in': {
            if (!Array.isArray(expectedValue))
                return false;
            if (Array.isArray(actualValue)) {
                return actualValue.some((value) => expectedValue.some((candidate) => areValuesEqual(value, candidate)));
            }
            return expectedValue.some((candidate) => areValuesEqual(actualValue, candidate));
        }
        case '$nin': {
            if (!Array.isArray(expectedValue))
                return false;
            if (Array.isArray(actualValue)) {
                return actualValue.every((value) => !expectedValue.some((candidate) => areValuesEqual(value, candidate)));
            }
            return !expectedValue.some((candidate) => areValuesEqual(actualValue, candidate));
        }
        case '$exists':
            return expectedValue ? actualValue !== undefined : actualValue === undefined;
        case '$regex': {
            if (typeof actualValue !== 'string')
                return false;
            const options = typeof allOperators.$options === 'string' ? allOperators.$options : '';
            const regex = expectedValue instanceof RegExp
                ? expectedValue
                : new RegExp(String(expectedValue), options);
            return regex.test(actualValue);
        }
        case '$options':
            return true;
        default:
            return false;
    }
}
function evaluateFieldCondition(actualValue, expectedCondition) {
    const conditionObject = expectedCondition && typeof expectedCondition === 'object'
        ? expectedCondition
        : null;
    if (!conditionObject) {
        return areValuesEqual(actualValue, expectedCondition);
    }
    const operatorKeys = Object.keys(conditionObject).filter((key) => key.startsWith('$'));
    if (operatorKeys.length === 0) {
        return areValuesEqual(actualValue, expectedCondition);
    }
    for (const operatorKey of operatorKeys) {
        if (!evaluateMongoOperator(operatorKey, actualValue, conditionObject[operatorKey], conditionObject)) {
            return false;
        }
    }
    return true;
}
function evaluateMongoCondition(condition, properties) {
    for (const [key, value] of Object.entries(condition)) {
        if (key === '$and') {
            if (!Array.isArray(value))
                return false;
            if (!value.every((item) => {
                if (!item || typeof item !== 'object')
                    return false;
                return evaluateMongoCondition(item, properties);
            })) {
                return false;
            }
            continue;
        }
        if (key === '$or') {
            if (!Array.isArray(value))
                return false;
            if (!value.some((item) => {
                if (!item || typeof item !== 'object')
                    return false;
                return evaluateMongoCondition(item, properties);
            })) {
                return false;
            }
            continue;
        }
        if (key === '$nor') {
            if (!Array.isArray(value))
                return false;
            if (value.some((item) => {
                if (!item || typeof item !== 'object')
                    return false;
                return evaluateMongoCondition(item, properties);
            })) {
                return false;
            }
            continue;
        }
        if (key === '$not') {
            if (!value || typeof value !== 'object')
                return false;
            if (evaluateMongoCondition(value, properties)) {
                return false;
            }
            continue;
        }
        const actualValue = getValueByPath(properties, key);
        if (!evaluateFieldCondition(actualValue, value)) {
            return false;
        }
    }
    return true;
}
function createMongoMatcher(condition) {
    let normalizedCondition = condition;
    if (typeof normalizedCondition === 'string') {
        try {
            normalizedCondition = JSON.parse(normalizedCondition);
        }
        catch {
            return undefined;
        }
    }
    if (!normalizedCondition || typeof normalizedCondition !== 'object') {
        return undefined;
    }
    const conditionObject = normalizedCondition;
    return {
        matches: (properties) => evaluateMongoCondition(conditionObject, properties),
    };
}
function ensureStyleMatcher(styleRule) {
    if (styleRule.mongo?.matches) {
        return;
    }
    const matcher = createMongoMatcher(styleRule.condition);
    if (matcher) {
        styleRule.mongo = matcher;
    }
}
function getResponseContentType(headers) {
    if (!headers || typeof headers !== 'object') {
        return 'image/png';
    }
    const record = headers;
    const value = record['content-type'] ?? record['Content-Type'];
    return typeof value === 'string' && value.length > 0 ? value : 'image/png';
}
function toArrayBuffer(data) {
    if (data instanceof ArrayBuffer) {
        return data;
    }
    if (ArrayBuffer.isView(data)) {
        return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    }
    // CapacitorHttp serializes arraybuffer responses as base64.
    if (typeof data === 'string' && data.length > 0) {
        try {
            const binary = atob(data);
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) {
                bytes[index] = binary.charCodeAt(index);
            }
            return bytes.buffer;
        }
        catch {
            return null;
        }
    }
    return null;
}
function createObjectUrlFromResponse(response) {
    if (!response || typeof response !== 'object') {
        return null;
    }
    const httpResponse = response;
    if (httpResponse.data instanceof Blob) {
        return URL.createObjectURL(httpResponse.data);
    }
    const arrayBuffer = toArrayBuffer(httpResponse.data);
    if (!arrayBuffer) {
        return null;
    }
    return URL.createObjectURL(new Blob([arrayBuffer], {
        type: getResponseContentType(httpResponse.headers),
    }));
}
function isExternalGraphicName(value) {
    return typeof value === 'string' && value.length > 0 && value !== 'undefined';
}
function collectGraphicUrls(style, urls) {
    if (!style) {
        return;
    }
    if (isExternalGraphicName(style.externalGraphic) && typeof style.uri === 'string' && style.uri.length > 0) {
        urls[style.externalGraphic] = style.uri;
    }
    for (const child of style.children ?? []) {
        collectGraphicUrls(child, urls);
    }
}
/**
 * NOTE:
 * 2 functions may cause issues here due to their use of Cordova:
 * - getSymbolURI (line 412 of the original class)
 * - loadSymbolCache (line 263 of the original class)
 *
 * For the moment, we implemented what was possible
 * We'll see how to deal with that depending on how it has to be used
 */
/**
 * Cache for loaded images to avoid redundant downloads
 */
const imageCache = {};
export class CollabStyler {
    constructor(userManager) {
        this._symbolCache = {};
        this._cacheLoading = [];
        // UserManager is optional - only needed for symbol loading from API
        // If not provided, external graphic features will fall back to default styling
        this._userManager = userManager;
        this.presets = new CollabStylePresets(this);
        this.defaultStyleFn = this.getFeatureStyleFn();
    }
    /**
     * Format properties with feature context
     * @param format The format configuration
     * @param feature The feature whose properties fill the `${name}` patterns. A missing property is replaced by an empty string.
     * @returns Formatted property value
     */
    formatProperties(format, feature) {
        if (!format || !format.replace || !feature)
            return format;
        // Replaces each ${name} with the value of the property (example: "Rue ${nom}" => "Rue Victor Hugo"), in one pass:
        // a value that contains ${...} itself is written as it is.
        // Without a value, the label would show "undefined" or "null".
        // The name cannot contain $ or {: with [^}]*, a text full of "${" without "}" took a time growing with the square of its length.
        return format.replace(/\$\{([^${}]*)\}/g, (_pattern, propertyName) => feature.get(propertyName) ?? '');
    }
    /**
     * Static factory method to get a style function for a collaborative layer
     * Creates a CollabStyler instance and returns its style function
     *
     * @param table The table configuration
     * @param cacheUrl The cache URL for resources
     * @param sourceOptions Additional source options (can include userManager for symbol loading)
     * @returns Style function compatible with OpenLayers StyleLike
     */
    static getFeatureStyleFunction(table, cacheUrl, sourceOptions) {
        const userManager = sourceOptions?.userManager;
        const styler = new CollabStyler(userManager);
        return styler.getFeatureStyleFn(table, cacheUrl, sourceOptions);
    }
    /**
     * Format feature style by processing all style properties
     * @param fstyle The feature style configuration
     * @param feature The feature to style
     * @returns Formatted feature style object
     */
    formatFeatureStyle(fstyle, feature) {
        if (!fstyle)
            return {};
        const fs = {};
        for (const i in fstyle) {
            fs[i] = this.formatProperties(fstyle[i], feature);
        }
        return fs;
    }
    /**
     * Get stroke LineDash style from featureType.style
     * @param fstyle The feature style configuration
     * @returns Line dash array or undefined
     */
    strokeLineDash(fstyle) {
        const width = Number(fstyle.strokeWidth) || 2;
        switch (fstyle.strokeDashstyle) {
            case 'dot': return [1, 2 * width];
            case 'dash': return [2 * width, 2 * width];
            case 'dashdot': return [2 * width, 4 * width, 1, 4 * width];
            case 'longdash': return [4 * width, 2 * width];
            case 'longdashdot': return [4 * width, 4 * width, 1, 4 * width];
            default: return undefined;
        }
    }
    /**
     * Create a Stroke style from feature style configuration
     * @param fstyle The feature style configuration
     * @returns OpenLayers Stroke object or undefined
     */
    stroke(fstyle) {
        if (fstyle.strokeOpacity === 0)
            return undefined;
        // A list of dashes given by the rule, or the one of its named dash style.
        const lineDash = fstyle.strokeLineDash ?? this.strokeLineDash(fstyle);
        const stroke = new Stroke({
            color: fstyle.strokeColor || "#00f",
            width: Number(fstyle.strokeWidth) || 1,
            lineDash: lineDash,
            lineCap: fstyle.strokeLinecap || "round"
        });
        if (fstyle.strokeOpacity !== undefined && fstyle.strokeOpacity < 1) {
            // asArray() returns the array OpenLayers keeps for this color: change a copy, or every style of that color changes.
            const colorArray = asArray(stroke.getColor()).slice();
            if (colorArray.length) {
                colorArray[3] = Number(fstyle.strokeOpacity); // fourth element is the opacity
                stroke.setColor(colorArray);
            }
        }
        return stroke;
    }
    /**
     * Create a Fill style from feature style configuration
     * @param fstyle The feature style configuration
     * @returns OpenLayers Fill or FillPattern object or undefined
     */
    fill(fstyle) {
        if (fstyle.fillOpacity === 0)
            return;
        let fill = new Fill({
            color: fstyle.fillColor || "rgba(255,255,255,0.5)",
        });
        if (fstyle.fillOpacity !== undefined && fstyle.fillOpacity < 1) {
            // asArray() returns the array OpenLayers keeps for this color: change a copy, or every style of that color changes.
            const colorArray = asArray(fill.getColor()).slice();
            if (colorArray.length) {
                colorArray[3] = Number(fstyle.fillOpacity); // fourth element is the opacity
                fill.setColor(colorArray);
            }
        }
        if (fstyle.fillPattern) {
            fill = new FillPattern({
                fill: fill,
                pattern: fstyle.fillPattern,
                color: fstyle.patternColor,
                angle: 45
            });
        }
        return fill;
    }
    /**
     * Get default circle image for point features
     * @returns OpenLayers Circle style
     */
    getDefaultCircleImage() {
        return new Circle({
            radius: 10,
            fill: new Fill({ color: 'rgba(255,0,0,.5)' }),
            stroke: new Stroke({ color: '#fff', width: 1.5 }),
        });
    }
    /**
     * Set image on a style based on feature style configuration
     * Creates point symbols from images, circles, or font icons
     * @param olStyle The OpenLayers style to modify
     * @param fstyle The feature style configuration
     * @param feature The feature being styled (unused for now)
     */
    setImage(olStyle, fstyle, _feature) {
        let image;
        const img = fstyle.img;
        if (img) {
            if (!imageCache[img]) {
                imageCache[img] = new Icon({ src: img });
            }
            image = imageCache[img];
        }
        else if (isExternalGraphicName(fstyle.externalGraphic)) {
            // Authenticated symbol is still loading via getSymbolURI.
            image = this.getDefaultCircleImage();
        }
        else {
            const radius = Number(fstyle.pointRadius) || 5;
            const graphic = {
                cross: [4, radius, 0, 0],
                square: [4, radius, undefined, Math.PI / 4],
                triangle: [3, radius, undefined, 0],
                star: [5, radius, radius / 2, 0],
                x: [4, radius, 0, Math.PI / 4],
                rectangle: [4, radius, undefined, Math.PI / 4] // added
            };
            switch (fstyle.graphicName) {
                case "cross":
                case "star":
                case "rectangle":
                case "square":
                case "triangle":
                case "x": {
                    const g = graphic[fstyle.graphicName] || graphic.square;
                    image = new RegularShape({
                        points: g[0],
                        radius: g[1],
                        radius2: g[2],
                        rotation: g[3],
                        stroke: this.stroke(fstyle),
                        fill: this.fill(fstyle)
                    });
                    if (fstyle.graphicName === 'rectangle') {
                        const canvas = image.getImage(1);
                        const newCanvas = document.createElement('canvas');
                        newCanvas.width = canvas.width;
                        newCanvas.height = canvas.height;
                        const newCtx = newCanvas.getContext("2d");
                        const canvasCtx = canvas.getContext("2d");
                        if (newCtx && canvasCtx) {
                            newCtx.drawImage(canvas, 0, 0, canvas.width, canvas.height, canvas.width / 4, 0, canvas.width / 2, canvas.height);
                            canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
                            canvasCtx.drawImage(newCanvas, 0, 0);
                        }
                    }
                    break;
                }
                case 'lightning':
                case 'church':
                    image = new FontSymbol({
                        glyph: this.getGlyph(fstyle.graphicName),
                        radius: radius,
                        rotation: Math.PI,
                        stroke: this.stroke(fstyle),
                        fill: this.fill(fstyle)
                    });
                    break;
                default:
                    image = new Circle({
                        radius: radius,
                        stroke: this.stroke(fstyle),
                        fill: this.fill(fstyle)
                    });
                    break;
            }
        }
        if (image) {
            olStyle.setImage(image);
        }
    }
    /**
     * Create a Text style from feature style configuration
     * @param fstyle The feature style configuration
     * @returns OpenLayers Text object or undefined
     */
    text(fstyle) {
        if (!fstyle.label)
            return undefined;
        const textOptions = {
            font: (fstyle.fontWeight || '')
                + " "
                + (fstyle.fontSize || '12') + 'px'
                + " "
                + (fstyle.fontFamily || 'Sans-serif'),
            text: fstyle.label || '',
            rotation: (fstyle.labelRotation || 0),
            textAlign: 'left',
            textBaseline: 'middle',
            offsetX: fstyle.labelXOffset || 0,
            offsetY: -(fstyle.labelYOffset || 0),
            stroke: new Stroke({
                color: fstyle.labelOutlineColor || '#fff',
                width: Number(fstyle.labelOutlineWidth) || 2
            }),
            fill: new Fill({
                color: fstyle.fontColor || '#000'
            })
        };
        return new Text(textOptions);
    }
    /**
     * This function was using Cordova to load symbols from the file system.
     * Instead of calling Capacitor here (we want to separate the logic)
     * We're passing the directory list as parameter
     *
     * To understand more about that, see the ol/style/Collaboratif.js file, line 263
     * @param entries Array of symbol cache entries with name and nativeURL
     */
    loadSymbolCache(entries) {
        this._cacheLoading = [];
        for (const entry of entries) {
            this._symbolCache[entry.name] = entry.nativeURL;
        }
    }
    /** Get ol style function as defined in featureType
     *
     * @param featureType Feature type configuration with style rules
     * @param cache Cache configuration (unused for now)
     * @param options Additional options including directoryList for symbol cache
     * @returns A style function that takes (feature, resolution) and returns Style or Style[]
     */
    getFeatureStyleFn(featureType, _cache, options) {
        featureType = featureType || {};
        // Direction style for showing circulation arrows on roads
        const directionStyle = new Style({
            text: new Text({
                text: '\u203A',
                font: "bold 25px Arial",
            })
        });
        // A table without style, named like a preset (e.g., batiment, toponyme), is drawn by that preset, with its default options.
        let presetFn;
        if (!featureType.style && featureType.name) {
            const methodName = featureType.name;
            if (typeof this.presets[methodName] === 'function') {
                presetFn = this.presets[methodName]();
            }
        }
        return (feature, res) => {
            // so, here should pass in parameter the directory list fetched from capacitor
            if (options?.directoryList) {
                this.loadSymbolCache(options.directoryList);
            }
            // The resolution is passed on: some presets, like toponyme, depend on the zoom.
            if (typeof presetFn === 'function') {
                return presetFn(feature, res);
            }
            // Handle conditional styles with children (e.g., style roads differently based on speed limit)
            let style = featureType.style;
            if (featureType.style?.children) {
                const props = feature.getProperties();
                delete props.geometry;
                // Find the first matching child style based on feature property conditions
                for (let i = 0; i < featureType.style.children.length; i++) {
                    const child = featureType.style.children[i];
                    ensureStyleMatcher(child);
                    if (child.mongo?.matches && child.mongo.matches(props)) {
                        style = child;
                        break;
                    }
                }
            }
            // Format the style with feature properties
            const fstyle = this.formatFeatureStyle((style || {}), feature);
            const symbolName = featureType.symbo_attribute && style?.name
                ? `${style.name}/${feature.get(featureType.symbo_attribute.name)}`
                : style && isExternalGraphicName(style.externalGraphic)
                    ? style.externalGraphic
                    : undefined;
            if (symbolName && style) {
                fstyle.radius = 5;
                fstyle.img = this.getSymbolURI(featureType, symbolName, Number(style.graphicWidth) || 16, Number(style.graphicHeight) || 16, feature, style.uri) ?? undefined;
            }
            // Create the OpenLayers style
            const olStyle = new Style({});
            const textStyle = this.text(fstyle);
            if (textStyle)
                olStyle.setText(textStyle);
            this.setImage(olStyle, fstyle, feature);
            const fillStyle = this.fill(fstyle);
            if (fillStyle)
                olStyle.setFill(fillStyle);
            const strokeStyle = this.stroke(fstyle);
            if (strokeStyle)
                olStyle.setStroke(strokeStyle);
            // Add direction arrows for linear features at high zoom levels
            let directionField;
            if (featureType.style?.directionField) {
                try {
                    directionField = JSON.parse(featureType.style.directionField);
                }
                catch {
                    directionField = null;
                    console.log("bad json direction field for style " + featureType.style.name);
                }
            }
            // Only show direction at high zoom (res < 2)
            if (res < 2 && directionField && typeof directionField === 'object') {
                if ('attribute' in directionField && 'sensDirect' in directionField && 'sensInverse' in directionField) {
                    const direct = directionField.sensDirect;
                    const inverse = directionField.sensInverse;
                    // Calculate rotation angle for direction arrow based on line geometry
                    // Arrow points along the line at its midpoint
                    const lrot = (sens, geom) => {
                        if (sens !== direct && sens !== inverse)
                            return 0;
                        const geometry = geom instanceof MultiLineString ? geom.getLineString(0) : geom;
                        if (!geometry)
                            return 0;
                        const coords = geometry.getCoordinates();
                        let x = 0, y = 0, dl = 0;
                        const length = geometry.getLength();
                        // Walk along segments until we reach the middle of the line
                        for (let i = 0; i < coords.length - 1; i++) {
                            x = coords[i + 1][0] - coords[i][0];
                            y = coords[i + 1][1] - coords[i][1];
                            dl += Math.sqrt(x * x + y * y);
                            if (dl >= length / 2)
                                break;
                        }
                        // Return rotation angle based on direction (direct vs inverse)
                        if (sens === direct) {
                            return -Math.atan2(y, x);
                        }
                        else {
                            return Math.PI - Math.atan2(y, x);
                        }
                    };
                    const sens = feature.get(directionField.attribute);
                    if (sens === direct || sens === inverse) {
                        const geom = feature.getGeometry();
                        if (geom && (geom instanceof LineString || geom instanceof MultiLineString)) {
                            const rotation = lrot(sens, geom);
                            directionStyle.getText()?.setRotation(rotation);
                            return [olStyle, directionStyle];
                        }
                    }
                }
            }
            return olStyle;
        };
    }
    /**
     * Return the urls of the symbols used for a feature type
     * @param featureType the feature type configuration
     * @returns Record mapping symbol names to their URIs
     */
    getUrls(featureType) {
        const urls = {};
        collectGraphicUrls(featureType.style, urls);
        if (featureType.styles) {
            for (const style of featureType.styles) {
                collectGraphicUrls(style, urls);
            }
        }
        return urls;
    }
    /**
     * Get image uri and save to cache if not already done
     *
     * Note: This method requires a properly initialized UserManager to load symbols from API.
     * If UserManager is not provided, it will return null and features will use fallback styling.
     *
     * @param featureType Feature type configuration
     * @param name Symbol name
     * @param width Symbol width
     * @param height Symbol height
     * @param feature The feature being styled
     * @param fallbackUri Direct style URI used when the symbol is not listed in `styles`
     * @returns Symbol URI from cache, or null if not yet loaded
     */
    getSymbolURI(featureType, name, width, height, feature, fallbackUri) {
        const cacheName = name.replace(/\//g, '_') + '_' + width + 'x' + height;
        // Already in cache
        if (this._symbolCache[cacheName]) {
            return this._symbolCache[cacheName];
        }
        const stylePictos = this.getUrls(featureType);
        const symbolUri = stylePictos[name] ?? fallbackUri;
        if (!symbolUri) {
            console.warn("Symbol not found in feature type styles:", name);
            return null;
        }
        if (this._cacheLoading.indexOf(cacheName) !== -1)
            return null;
        // Check if UserManager is available for API calls
        const apiClient = this._userManager?.apiClient;
        const getDocument = apiClient?.getDocument?.bind(apiClient);
        if (typeof getDocument !== 'function') {
            console.warn("UserManager not initialized - cannot load symbol from API");
            return null;
        }
        const img = `${symbolUri}${symbolUri.includes('?') ? '&' : '?'}width=${width}&height=${height}`;
        this._cacheLoading.push(cacheName);
        getDocument(img)
            .then((response) => {
            const objectUrl = createObjectUrlFromResponse(response);
            if (!objectUrl) {
                console.warn('Failed to convert symbol response to an image URL', name);
                return;
            }
            this._symbolCache[cacheName] = objectUrl;
            feature.changed();
        })
            .catch((error) => {
            console.warn('Failed to load symbol from API', error);
        })
            .finally(() => {
            const index = this._cacheLoading.indexOf(cacheName);
            if (index !== -1) {
                this._cacheLoading.splice(index, 1);
            }
        });
        return null;
    }
    /**
     * Get the glyph for a graphic
     * @param graphicName the name of the graphic
     * @returns the glyph for the graphic
     */
    getGlyph(graphicName) {
        switch (graphicName) {
            case "lightning": return "fa-bolt";
            case "church": return "fa-venus";
            default: return null;
        }
    }
}
//# sourceMappingURL=CollabStyler.js.map