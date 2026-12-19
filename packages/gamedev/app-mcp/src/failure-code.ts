/**
 * The server side of failure codes, a WASD Engine extension: an app MCP server
 * names the code of an error result's failure in the result's `_meta` under
 * {@link FAILURE_CODE_META_KEY}, such as a `WorkerError`'s code or
 * {@link SCRIPT_ERROR}, and the Host's MCP client then fails the call with
 * that code. The key equals the constant of the same name in
 * `@deepseek-ai/dsh-mcp-client`; it is repeated here so that a server process
 * does not load the MCP client.
 *
 * @module
 */

/** Key, in an error result's `_meta`, of the failure's code. */
export const FAILURE_CODE_META_KEY = 'io.github.wasdengine/failure'

/** Code of a failure that the agent's own script or code raised, such as an exception in `execute_python`'s code. */
export const SCRIPT_ERROR = 'SCRIPT_ERROR'
