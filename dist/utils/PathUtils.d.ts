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
    sanitizeFileName(filename: string): string;
    /**
     * Replaces the dots and the spaces at the end of a name with one _, because Windows refuses them.
     * A loop rather than the expression /[. ]+$/, whose time grows with the square of the length of a run of spaces.
     */
    private replaceTrailingDotsAndSpaces;
    /**
     * Get the domain from a full URL
     * @param url like https://example.com/path/file.html
     * @returns the escaped domain, like example_com, or the whole URL with its dots escaped when it has no domain
     */
    getEscapedDomainFromURL(url: string): string;
}
//# sourceMappingURL=PathUtils.d.ts.map