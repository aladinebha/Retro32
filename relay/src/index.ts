export { type AgentConnection, type AgentOptions, type AgentSession, connectAgent } from './agent-client.ts';
export { connectHost, type HostClientOptions, type HostConnection, type HostSession, type PairingCode, RelayError } from './host-client.ts';
export { boundedLines, type Line } from './lines.ts';
export { AttemptGuard, CODE_LENGTH, formatCode, newCode, normalizeCode, PairingBook } from './pairing.ts';
export {
  type AgentFrame,
  type HostFrame,
  isObject,
  type Json,
  type JsonObject,
  type Limits,
  PROTOCOL,
  parseFrame,
  printable,
  RELAY_CODES,
  type RpcErrorBody,
  type RpcId,
  type RpcRequest,
  type RpcResponse,
  rpcError,
  type ToAgentFrame,
  type ToHostFrame,
} from './protocol.ts';
export { checkCall, METHOD_SCOPES, type MethodInfo, SCOPES, type Scope, type Verdict, withRead } from './scopes.ts';
export { type AuditEvent, CLOSE, DEFAULT_LIMITS, type RelayLimits, type RelayOptions, RelayServer } from './server.ts';
export { endpoint, isLoopback, type WebSocketClass } from './socket.ts';
