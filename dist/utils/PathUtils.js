/**
 * Class listing a few helpers to manipulate strings and paths
 *
 */
export default class PathUtils {
    /**
     * Inspired from the CordovApp.File.fileName function in CordovApp, File.js line 60
     * @param filename name of a file to sanitize
     * @returns sanitized filename
     */
    sanitizeFileName(filename) {
        const illegalRe = /[/?<>\\:*|":]/g;
        //eslint-disable-next-line
        var controlRe = /[\x00-\x1f\x80-\x9f]/g;
        const reservedRe = /^\.+$/;
        const windowsReservedRe = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
        const sanitized = (filename || '_')
            .replace(illegalRe, '_')
            .replace(controlRe, '_')
            .replace(reservedRe, '_')
            .replace(windowsReservedRe, '_');
        return this.replaceTrailingDotsAndSpaces(sanitized);
    }
    /**
     * Replaces the dots and the spaces at the end of a name with one _, because Windows refuses them.
     * A loop rather than the expression /[. ]+$/, whose time grows with the square of the length of a run of spaces.
     */
    replaceTrailingDotsAndSpaces(name) {
        let end = name.length;
        while (end > 0 && (name[end - 1] === '.' || name[end - 1] === ' ')) {
            end--;
        }
        return end < name.length ? name.slice(0, end) + '_' : name;
    }
    /**
     * Get the domain from a full URL
     * @param url like https://example.com/path/file.html
     * @returns the escaped domain, like example_com, or the whole URL with its dots escaped when it has no domain
     */
    getEscapedDomainFromURL(url) {
        // The domain follows the protocol and the slashes, and stops at the first ':', '/', '?', '#' or space.
        // The expression describing the whole URL took several seconds on a long URL made on purpose.
        const match = url.match(/^(?:(?:https?|ftp):)?\/*([^:/?#\s]+)/);
        const domain = match ? match[1] : url;
        return domain.replace(/\./g, '_');
    }
}
//# sourceMappingURL=PathUtils.js.map