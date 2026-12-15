/**
 * This class aims to manage extents caching
 * Handles pre-saved areas for the cache manager
 * @migrated from: ol/cache/CacheExtents.js
 */
import { extend } from 'ol/extent';
import { createEmpty } from 'ol/extent';
export default class ExtentManager {
    constructor(storage) {
        this.storage = storage;
        this.EXTENT_PREFIX = 'extent:';
    }
    /**
     * Adds or replaces a named extent area
     * @param name - Name of the extent area (generated if not provided)
     * @param extents - Single extent or array of extents
     * @returns The name used to store the extents
     */
    async addExtent(name, extents) {
        const extentArray = Array.isArray(extents) ? extents : [extents];
        // Generate a default name that no area uses yet, or the new area would replace it
        if (!name || name.trim() === '') {
            const existingNames = await this.getNames();
            let number = existingNames.length;
            while (existingNames.includes(`Sans titre ${number}`)) {
                number++;
            }
            name = `Sans titre ${number}`;
        }
        const key = this.EXTENT_PREFIX + name;
        await this.storage.saveMetadata(key, {
            id: key,
            name: name,
            type: 'vector',
            created: new Date(),
            modified: new Date(),
            size: 0,
            extra: {
                extents: extentArray
            }
        });
        return name;
    }
    /**
     * Appends a single extent to an existing named area
     * @param name - Name of the extent area
     * @param extent - Extent to append
     */
    async appendExtent(name, extent) {
        const existing = await this.get(name);
        const extents = existing.length > 0 ? [...existing, extent] : [extent];
        await this.addExtent(name, extents);
    }
    /**
     * Retrieves the extent array for a given name
     * Returns empty array if not found
     * @param name - Name of the extent area
     * @returns Array of extents
     */
    async get(name) {
        const key = this.EXTENT_PREFIX + name;
        const metadata = await this.storage.getMetadata(key);
        if (!metadata || !metadata.extra?.extents) {
            return [];
        }
        return metadata.extra.extents;
    }
    /**
     * Retrieves a single extent for a given name (alias for get)
     * @param name - Name of the extent area
     * @returns Array of extents
     */
    async getExtent(name) {
        return this.get(name);
    }
    /**
     * Returns all stored extent names
     * @returns Array of extent area names
     */
    async getNames() {
        const allMetadata = await this.storage.listMetadata(this.EXTENT_PREFIX);
        return allMetadata
            .filter(meta => meta.id.startsWith(this.EXTENT_PREFIX))
            .map(meta => meta.id.substring(this.EXTENT_PREFIX.length));
    }
    /**
     * Returns key-value pairs of extent names
     * @returns Object mapping names to themselves
     */
    async getExtentNames() {
        const names = await this.getNames();
        const extentNames = {};
        for (const name of names) {
            extentNames[name] = name;
        }
        return extentNames;
    }
    /**
     * Removes a named extent area
     * @param name - Name of the extent area to remove
     */
    async deleteExtent(name) {
        const key = this.EXTENT_PREFIX + name;
        await this.storage.deleteMetadata(key);
    }
    /**
     * Retrieves a single extent that encompasses all extents for the given name(s)
     * Unions multiple extent boxes into one bounding box that contains all of them
     * @param names - Single name or array of names
     * @returns Combined extent
     */
    async getAllInOneExtent(names) {
        const extent = createEmpty();
        const extents = Array.isArray(names)
            ? await this.getAllExtents(names)
            : await this.get(names);
        // Expand the bounding box to include each extent
        for (const ext of extents) {
            extend(extent, ext);
        }
        return extent;
    }
    /**
     * Retrieves all extents for multiple names as a flat array
     * @param names - Array of extent area names
     * @returns Flattened array of all extents
     */
    async getAllExtents(names) {
        if (!Array.isArray(names)) {
            throw new Error("names parameter must be an array");
        }
        const extentsArrays = await Promise.all(names.map(name => this.get(name)));
        return extentsArrays.flat();
    }
}
//# sourceMappingURL=ExtentManager.js.map