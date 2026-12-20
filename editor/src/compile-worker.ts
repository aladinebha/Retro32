/**
 * The editor's compile Worker: TypeScript's checker and transpiler, with the text of the library files and of the `retro32` API
 * declarations bundled in, so scripts are checked and compiled in the browser with the same code the Node tool runs
 * (`scripting/src/script-check.ts`, ADR 0014). It is a separate file because the TypeScript compiler is large: the editor loads it
 * the first time a script is checked or a game with scripts is played.
 *
 * It holds nothing of the project between requests and talks only to the page that started it.
 */
import scriptApi from 'virtual:script-api';
import libs from 'virtual:ts-libs';
import { checkScripts, compileInPage } from '@retro32/scripting/script-transpile';
import ts from 'typescript';
import { type CompileReply, isCompileRequest } from './compile-protocol.ts';

const env = { api: scriptApi, readLib: (name: string): string | undefined => (Object.hasOwn(libs, name) ? libs[name] : undefined) };

/** `self` in a Worker, which the page's DOM typings do not describe. */
const scope = self as unknown as { onmessage: ((ev: MessageEvent) => void) | null; postMessage(m: unknown): void };

scope.onmessage = (ev) => {
  const m: unknown = ev.data;
  if (!isCompileRequest(m)) return;
  let reply: CompileReply;
  try {
    if (m.type === 'check') reply = { id: m.id, ok: true, diagnostics: checkScripts(ts, env, m.sources), scripts: [] };
    else reply = { id: m.id, ok: true, ...compileInPage(ts, env, m.sources) };
  } catch (e) {
    reply = { id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  scope.postMessage(reply);
};
