// Common transport adapter only. Preserve native JSON-RPC stdout.
// The pinned legacy ConsoleLogger.info uses stdout, which is not a JSON-RPC frame.
import util from 'node:util';
console.info=(...values)=>process.stderr.write(util.format(...values)+'\n');
await import('/app/mcp/dist/index.js');
