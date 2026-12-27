import { apiDescribe } from './api.ts';
import { assetCommands } from './assets.ts';
import { bodyCommands } from './bodies.ts';
import { cinematicCommands } from './cinematics.ts';
import { heroCommands } from './heroes.ts';
import { languageCommands } from './languages.ts';
import { lookCommands } from './looks.ts';
import { meshCommands } from './meshes.ts';
import { modelCommands } from './models.ts';
import { movementCommands } from './movements.ts';
import { noteCommands } from './notes.ts';
import { paletteCommands } from './palettes.ts';
import { progressCommands } from './progress.ts';
import { projectCommands } from './project.ts';
import { runtimeCommands } from './runtime.ts';
import { skeletonCommands } from './skeletons.ts';
import { soundCommands } from './sounds.ts';
import { spriteCommands } from './sprites.ts';
import { storyCommands } from './story.ts';
import { testingCommands } from './testing.ts';
import { tileCommands } from './tiles.ts';
import { variableCommands } from './variables.ts';
import { worldCommands } from './world.ts';

export { CONVENTIONS, PROTOCOL } from './api.ts';
export { ASSET_FIELDS, COMPONENT_NAMES } from './util.ts';

/** The commands that work on the project document. */
export const documentCommands = [
  apiDescribe,
  ...projectCommands,
  ...worldCommands,
  ...assetCommands,
  ...meshCommands,
  ...modelCommands,
  ...skeletonCommands,
  ...movementCommands,
  ...bodyCommands,
  ...spriteCommands,
  ...paletteCommands,
  ...heroCommands,
  ...tileCommands,
  ...lookCommands,
  ...soundCommands,
  ...storyCommands,
  ...cinematicCommands,
  ...languageCommands,
  ...variableCommands,
  ...progressCommands,
  ...noteCommands,
  ...runtimeCommands,
  ...testingCommands,
];
