/** What the MCP server tells a client about itself, in words an agent can act on. Kept short: it is read on every connection. */

export const SERVER_NAME = 'retro32';
export const SERVER_TITLE = 'retro32 game engine';

export function instructions(paired: boolean): string {
  return [
    "retro32 is a lightweight engine for small 2D and 3D games. These tools build, run and test a game project on a person's machine; you never touch its files directly.",
    paired
      ? ''
      : 'You are not connected to a host yet. A person starts one with `retro32 host` and reads you a pairing code: call relay.pair with it (the code works once and expires in a few minutes). Then ask for the tool list again.',
    'Typical work: project.open or project.create; build with scene.*, entity.*, component.*, asset.* and script.*; script.validate; then runtime.run, runtime.step, runtime.state, runtime.assert and runtime.screenshot to see that it plays; write test.write files and save replay.save recordings so the game can be checked again later; project.save.',
    'Every result carries "revision". Tools that change the project accept "ifRevision" (fail if someone else changed it) and "dryRun". Use commands.batch for changes that belong together: all of them or none. Errors say what to do next; the symbolic code is in structuredContent.error.code.',
    'Some actions need a person to approve them (saving over existing files, removing things). The call fails with CONFIRMATION_REQUIRED and a request id, and nothing has happened yet. Tell the person what you want to do, ask them to approve it in the retro32 host, then repeat the same call with "confirmation" set to the id. Do not look for ways around an approval.',
    'Games run in a sandbox (a headless browser without network access). Calls that run the game (runtime.step, test.run, replay.play) take up to their maxMs; many clients give up after 60 seconds, so keep maxMs under 50000 and call again when the result says it stopped because of time.',
  ]
    .filter(Boolean)
    .join('\n\n');
}
