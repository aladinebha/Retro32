<!--
The brief of 2026-12-24, word for word as the person wrote it in the project chat, after the words "also after what we have ,". Only empty lines and the
marks for headings are added, so that it reads as a document. It says what is wished for and not what exists: for that see STATUS.md.
-->

# retro32 — Master Product Evolution & Architecture Improvement

You are the Principal Game Engine Architect, Game Design Director, Creative Director, Senior UX Engineer and Technical Lead for retro32.

Your mission is to evolve retro32 into a modern, browser-native game creation platform inspired by the philosophy, identity, atmosphere and storytelling of the PlayStation 1 and Game Boy generations.

This is not a request to build a retro emulator, a simple game maker, or an AI game generator.

We are building a modern creative environment where an individual can design, develop, direct, test and publish complete 2D and 3D games, including games with approximately 10 hours of structured gameplay, cinematic sequences, characters, environments, stories, dialogue, sound and polished presentation.

The platform must be powerful enough for ambitious projects but approachable enough that a beginner can create something meaningful without understanding every technical subsystem.

## 1. PRODUCT IDENTITY AND PHILOSOPHY

The central philosophy

Take inspiration from what made the PlayStation 1 and Game Boy generations memorable:

* Strong artistic identity.
* Memorable characters.
* Atmospheric environments.
* Creative use of limitations.
* Distinctive sound design and music.
* Strong visual silhouettes.
* Immersive worlds.
* Meaningful exploration.
* Memorable boss encounters.
* Creative camera direction.
* Emotional storytelling.
* Gameplay-first design.
* Strong artistic coherence.

Do NOT reproduce their original technical limitations.

The engine should combine the soul of retro games with modern technology and production capabilities.

Think:

A PS1-inspired adventure with beautiful modern lighting, high-resolution assets, cinematic camera movements, detailed environments and fluid animation.

A Game Boy-inspired game with an expressive monochrome or limited-palette visual identity, but modern effects, sophisticated animation, smooth transitions and rich audio.

A futuristic game-development machine that makes these experiences accessible.

Visual identity

The product itself should feel like a futuristic creative instrument.

Design references:

* Apple's product presentation websites: clarity, typography, spacing, hierarchy, smooth transitions and carefully composed visual storytelling.
* Futuristic hardware interfaces.
* PS1 and Game Boy industrial design.
* Premium creative software.
* Subtle retro-computing references.
* Minimalist but expressive interfaces.

Avoid generic SaaS dashboards, generic AI chat interfaces, excessive gradients, unnecessary glassmorphism and crowded panels.

The UI should feel premium, intentional, responsive and exceptionally polished.

The retro aesthetic belongs in the visual language, not in poor usability.

## 2. THE CREATION EXPERIENCE

The user should be able to create a complete game through an integrated workflow.

The creation process should support:

1. Create a project.
2. Select 2D or 3D.
3. Choose an artistic direction or template.
4. Create or import characters.
5. Build environments and levels.
6. Design gameplay mechanics.
7. Create quests and missions.
8. Build dialogue and branching stories.
9. Create cinematics.
10. Add music, sound and atmosphere.
11. Test gameplay.
12. Profile and optimize.
13. Package and publish.

The workflow must not force users to jump between disconnected tools.

Provide two complementary working modes:

Visual mode: scene editing, asset manipulation, timeline editing, character creation, level design and visual scripting.

Technical mode: scripting, advanced properties, debugging, project inspection, performance analysis and engine configuration.

Users should be able to switch between them without losing work.

Do not force a beginner to use code, but never limit advanced users to simplified visual tools.

## 3. COMPLETE GAME PRODUCTION AND LONG-FORM STORYTELLING

This is one of the most important product requirements.

retro32 must support complete games rather than isolated scenes or short demonstrations.

A user should be able to design a game with approximately 10 hours of gameplay.

Introduce a dedicated Game Director / Story Studio.

It should organize a game into:

* Game overview.
* World and lore.
* Characters and relationships.
* Acts.
* Chapters.
* Missions.
* Objectives.
* Quests.
* Levels.
* Scenes.
* Dialogue.
* Cinematics.
* Boss encounters.
* Collectibles.
* Gameplay progression.
* Save checkpoints.
* Endings.

The system should make it possible to visualize the entire game structure.

A chapter should be able to contain multiple levels, cinematics, gameplay sequences, dialogue and transitions.

Support:

* Main quests.
* Optional quests.
* Branching decisions.
* Multiple endings.
* Persistent game variables.
* Mission dependencies.
* Character relationships.
* Inventory and progression.
* Checkpoints.
* Save/load systems.
* Scene transitions.
* Unlockable content.
* Conditional events.

A user should be able to understand the entire narrative structure from a single high-level interface.

Provide a visual graph or timeline representing the game's progression.

The editor must support long projects without requiring every level or mission to be loaded into memory simultaneously.

Define asset streaming, scene loading, resource lifetime and save-game architecture accordingly.

Do not hardcode a 10-hour limit. Ten hours is a product-design benchmark, not an engine constraint.

## 4. CINEMATIC STUDIO — 2D AND 3D

Cinematics must be a first-class engine feature, not an improvised sequence of gameplay scripts.

Create a dedicated Cinematic Studio.

It must work for both 2D and 3D projects.

Timeline editor

Support:

* Multiple tracks.
* Keyframes.
* Camera tracks.
* Character animation tracks.
* Object transformation tracks.
* Dialogue tracks.
* Subtitle tracks.
* Audio and music tracks.
* Visual effects tracks.
* Event tracks.
* Scene transition tracks.
* Animation blending.
* Timeline markers.
* Nested sequences.
* Timeline playback and scrubbing.
* Time scaling.
* Looping and preview.

3D cinematics

Support:

* Camera cuts.
* Camera movement.
* Camera rails and paths.
* Camera targets.
* Dolly and tracking shots.
* Zoom and focus effects where supported.
* Character positioning.
* Facial animation where supported.
* Animation blending.
* Lighting changes.
* Environment changes.
* Particle effects.
* Cinematic transitions.

2D cinematics

Support:

* Camera movement across 2D environments.
* Parallax layers.
* Sprite animation.
* Character staging.
* Dialogue presentation.
* Screen transitions.
* Animated backgrounds.
* Particle effects.
* Zoom and camera shake.
* Layered visual storytelling.

Gameplay integration

A cinematic must be able to:

* Temporarily take control of the camera.
* Lock or restrict player input.
* Play animations.
* Trigger dialogue.
* Change environments.
* Spawn or remove entities.
* Play sound and music.
* Modify game variables.
* Trigger gameplay events.
* Return control to the player.

Provide cinematic events that can be inspected, tested and replayed deterministically where possible.

Support skippable cinematics, pause, subtitle settings and localization.

The cinematic system should use the existing deterministic simulation model where appropriate, while clearly separating presentation-time animation from gameplay simulation.

## 5. CHARACTER AND ASSET CREATION

Create an integrated Character Studio and Asset Studio.

The goal is not to replace Blender or professional DCC software.

The goal is to make common game-creation tasks possible inside retro32.

Support:

* Character creation from primitives.
* Modular character assembly.
* Mesh editing.
* Material editing.
* Textures.
* Sprite sheets.
* 2D skeletal animation.
* 3D skeletons and rigging.
* Animation clips.
* Keyframe editing.
* Animation blending.
* Character previews.
* Reusable character templates.
* Import and export of common formats, especially glTF/GLB.
* Asset validation.
* Asset previews and metadata.

For 2D:

* Sprite editor.
* Pixel-art-oriented workflows.
* Sprite-sheet animation.
* Tilemap editor.
* Palette management.
* Layer management.
* Animation timelines.

For 3D:

* Low-poly modeling tools.
* Mesh manipulation.
* Material and texture workflows.
* Skeletons.
* Rigging.
* Animation clips.
* Lighting previews.

Preserve the ability to use externally created assets.

Do not lock projects into proprietary asset formats.

## 6. 2D AND 3D RENDERING PHILOSOPHY

Both rendering systems are first-class citizens.

Do not make 2D a secondary feature of a 3D-first engine.

2D

Support:

* Pixel-art workflows.
* High-resolution sprites.
* Sprite batching.
* Tilemaps.
* Parallax.
* Particles.
* Layering.
* Camera systems.
* Skeletal animation.
* Post-processing.
* Palette effects.
* Smooth movement.
* High-quality transitions.

Allow users to create Game Boy-inspired, arcade-inspired and modern 2D experiences without being restricted to low-resolution output.

3D

Support:

* Low-poly and high-poly geometry.
* Modern mesh and material workflows.
* Advanced lighting.
* Shadows.
* Fog.
* Post-processing.
* Particles.
* Animation.
* Cameras.
* Skeletal animation.
* Modern rendering quality.

Provide optional artistic effects inspired by PS1 aesthetics:

* Vertex snapping.
* Affine texture mapping.
* Dithering.
* Limited color palettes.
* Low-resolution rendering.
* Pixelated post-processing.
* Retro fog.
* Perspective and camera effects.

These effects must be configurable independently.

Never make them mandatory.

A user must be able to create a modern-looking 3D game as well as a PS1-inspired game.

## 7. USER EXPERIENCE AND INTERFACE DESIGN

The editor should be one of the strongest aspects of retro32.

Design the experience before implementing large UI features.

The editor must feel fluid, premium and coherent.

Design principles:

* Clear visual hierarchy.
* Minimal unnecessary interface elements.
* Consistent spacing and typography.
* Smooth animations.
* Contextual controls.
* Fast navigation.
* Keyboard shortcuts.
* Drag and drop.
* Search everywhere.
* Undo and redo.
* Command palette.
* Helpful onboarding.
* Tooltips and contextual explanations.
* Responsive layout.
* Dark and light themes where appropriate.
* Accessible interaction and readable contrast.

Create dedicated workspaces:

1. Home / Project Hub.
2. Game Director / Story Studio.
3. Scene Editor.
4. 2D Workspace.
5. 3D Workspace.
6. Character Studio.
7. Cinematic Studio.
8. Animation Studio.
9. Asset Browser.
10. Audio Studio.
11. Script Editor.
12. Debugger and Profiler.
13. Game Preview.

Avoid showing every tool simultaneously.

Use contextual panels, workspace layouts and collapsible sections.

The UI should remain smooth even in large projects.

Prioritize interaction latency, efficient rendering, virtualization for large lists and incremental updates.

## 8. SOUND AND ATMOSPHERE

Audio must be part of the engine, not an afterthought.

Design an audio architecture supporting:

* Music tracks.
* Sound effects.
* Ambient sound.
* Positional 3D audio.
* 2D audio.
* Audio buses.
* Volume control.
* Mixing.
* Crossfades.
* Looping.
* Audio events.
* Dialogue audio.
* Cinematic synchronization.
* Audio streaming.
* Asset management.

Support atmospheric sound design, which is essential to the PS1-inspired experience.

## 9. PERFORMANCE AND TECHNICAL QUALITY

Maintain the existing architecture where it is sound.

Do not rewrite working systems simply to make the architecture look cleaner.

Inspect and preserve:

* Rust/WASM core.
* Deterministic simulation.
* Fixed-step clock.
* Separate 2D and 3D passes.
* WebGPU and WebGL2 backend strategy.
* Sandboxed script execution.
* Worker isolation.
* Command dispatcher.
* Revisioned project document.
* Undo/redo and history.
* Headless runner.
* Replay and state hashes.
* MCP and relay architecture.

Improve the architecture where necessary.

Priorities:

* Smooth editor interactions.
* Smooth gameplay.
* Low input latency.
* Efficient asset loading.
* Efficient memory management.
* Incremental compilation.
* Incremental document updates.
* Scene streaming.
* Resource caching.
* GPU resource lifetime management.
* Background tasks where appropriate.
* Stable runtime behavior.
* Robust recovery from errors.

Target smooth 60 FPS gameplay as a baseline on reasonable modern hardware, with higher refresh rates where possible.

Do not promise a frame rate without measurement.

Establish performance budgets and repeatable benchmarks.

The editor must not block the game runtime unnecessarily.

## 10. AI INTEGRATION

AI must remain optional.

retro32 is a game engine first.

The existing command API and MCP architecture are important foundations. Extend them rather than creating a separate AI-only editing system.

The same capabilities must be available to:

* Human users through the editor.
* CLI tools.
* Automated tests.
* External AI agents through MCP.

Potential AI-assisted workflows:

* Generate a mission outline.
* Suggest a quest structure.
* Create dialogue drafts.
* Explain project errors.
* Suggest scene layouts.
* Generate scripting scaffolds.
* Analyze game progression.
* Review cinematic sequences.
* Identify missing assets.
* Propose performance optimizations.

AI must never silently overwrite important user work.

Require previews, revisions, confirmations and undo support.

AI must not become a runtime dependency.

Users must be able to build, test and publish games without an AI provider.

## 11. PROJECT ARCHITECTURE EVOLUTION

Before implementation, inspect the complete repository.

Read:

* The existing architecture documentation.
* MASTER_PROMPT.md.
* ADRs.
* Backlog.
* Security model.
* Command definitions.
* Runtime protocol.
* Tests.
* Existing editor-related code, if any.

Verify every claimed capability in the source code.

Do not assume documentation is always up to date.

Produce a gap analysis between the existing architecture and this new product vision.

In particular, investigate whether the architecture needs new modules or abstractions for:

* Story and narrative data.
* Game progression.
* Quest and mission systems.
* Cinematic sequences.
* Timeline and keyframe editing.
* Audio.
* Asset import and processing.
* Editor workspaces.
* Save-game persistence.
* Scene streaming.
* Localization.
* Publishing and packaging.

Define stable data contracts before implementing interconnected systems.

Keep the engine core independent of the editor and AI.

Keep runtime dependencies minimal.

Do not put editor-only dependencies into the exported game runtime.

Do not introduce a large framework merely because it is fashionable.

## 12. IMPLEMENTATION STRATEGY

Do not attempt to implement the entire vision in one enormous change.

Start with an architecture and product audit.

Deliver:

1. Current implementation inventory.
2. Gap analysis.
3. Updated product vision.
4. Proposed architecture.
5. Proposed repository structure.
6. Data model proposals.
7. Required ADRs.
8. Dependency map.
9. Performance strategy.
10. Security implications.
11. UX/workspace design.
12. Phased implementation roadmap.
13. Testing and acceptance criteria.
14. Risks and unresolved decisions.

Then propose implementation phases.

Each phase must include:

* Objective.
* User-facing outcome.
* Technical changes.
* Modules affected.
* Dependencies.
* Tests.
* Acceptance criteria.
* Risks.
* Estimated complexity.

Suggested high-level order:

Phase A — Architecture and product foundations.

Phase B — Core asset pipeline and audio foundations.

Phase C — Editor shell, project hub and workspace system.

Phase D — Scene editor and improved 2D/3D workflows.

Phase E — Game Director and long-form narrative architecture.

Phase F — Cinematic Studio and timeline system.

Phase G — Character, animation and asset creation tools.

Phase H — Save systems, progression, streaming and publishing.

Phase I — Performance, UX polish and production readiness.

Reorder these phases if the dependency analysis justifies it.

Do not confuse architectural readiness with feature completeness.

## 13. VISUAL DESIGN DELIVERABLES

Before building the entire editor, create a coherent design direction.

Provide:

* Product design principles.
* Design tokens.
* Typography system.
* Color system.
* Spacing system.
* Iconography direction.
* Motion principles.
* Workspace layout concepts.
* Main navigation.
* Project hub concept.
* Scene editor concept.
* Game Director concept.
* Cinematic Studio concept.
* Asset browser concept.

Use actual implementation-ready layouts and prototypes where possible.

Do not merely describe a beautiful UI in prose.

The interface must be usable, not just visually impressive.

## 14. WORKING RULES

You are responsible for protecting the project's long-term quality.

Rules:

1. Inspect before modifying.
2. Never assume a feature exists without verifying it.
3. Never remove working functionality without explicit justification.
4. Never rewrite a stable subsystem without demonstrating why.
5. Keep architecture documentation synchronized with implementation.
6. Write ADRs for significant architectural decisions.
7. Preserve security boundaries.
8. Preserve deterministic tests where required.
9. Add regression tests for changes.
10. Measure performance instead of guessing.
11. Keep modules cohesive and interfaces explicit.
12. Avoid unnecessary dependencies.
13. Avoid placeholder implementations presented as complete features.
14. Do not silently downgrade 2D or 3D capabilities.
15. Do not sacrifice usability for technical sophistication.
16. Keep the product usable without AI.
17. Maintain compatibility or provide explicit migration paths for project formats.

If multiple specialized agents are available, delegate independent research and reviews. Keep one lead architect responsible for decisions and integration.

Do not allow multiple agents to modify the same files without an explicit coordination plan.

## 15. FIRST TASK — DO NOT IMPLEMENT YET

Your first task is to conduct a serious audit of the existing retro32 repository.

Do not immediately start coding.

I want you to understand what already exists, what is missing, what must change and what must remain untouched.

Return a structured proposal with:

A. Your understanding of retro32's intended identity.

B. Current architecture assessment.

C. Technical and product gaps.

D. Recommended target architecture.

E. Proposed editor and UX design.

F. Game Director and long-form storytelling design.

G. Cinematic architecture for 2D and 3D.

H. Performance and scalability strategy.

I. Security and backward-compatibility considerations.

J. Prioritized implementation roadmap.

K. The first three implementation milestones with precise acceptance criteria.

L. Architectural decisions requiring my approval.

Be critical.

Challenge my assumptions when appropriate.

If a proposed feature would create unnecessary complexity, explain why and offer a better design.

Do not modify source code or begin implementation until I approve the proposed direction.

The objective is not to create the largest engine possible.

The objective is to create an exceptional, coherent, beautiful and technically sound game-creation experience.

retro32 should make creating a complete, atmospheric and memorable game feel achievable.
