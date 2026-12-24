import {
  audio,
  Behavior,
  type Cell,
  type DialogueAccess,
  type Entity,
  input,
  log,
  math,
  rng,
  type Tilemap2DAccess,
  time,
  type Vec2,
  vars,
  world,
} from 'retro32';

/** What the squares do. These are the numbers of their pictures in the sheet "squares": paint the board with them. */
const START = 0;
const FORWARD = 2;
const BACK = 3;
const AGAIN = 4;
const REST = 5;
const CARD = 6;
const TREASURE = 7;

/** One who plays: somebody with a pawn. */
interface Player {
  pawn: Entity;
  /** Its head on the line at the top. */
  head: Entity | undefined;
  /** The square it stands on; 0 is the start. */
  square: number;
  computer: boolean;
  /** Has to miss its next turn. */
  tired: boolean;
}

/** Something that takes a while. See `onUpdate`. */
type Scene<T = void> = Generator<void, T, void>;

/**
 * The rules of the game, from the title to the treasure.
 *
 * The game is written down like a play, one thing after the other. `yield` waits for the next step of the game (there are 60 in a second), and
 * `yield* something()` does something and goes on when it is finished. So a turn reads as it is played: roll, walk, see what the square does.
 *
 * The board is the tile map "Board": paint other squares, or another way, from the flag to the cross. Squares that touch each other are the way.
 * The cards are the passages of the dialogue "cards" in the Story tab. The names of the pawns are the names that the game calls them.
 */
export default class Game extends Behavior<{
  /** How many play in all. The computer plays for those who are not there. @min 2 @max 4 */
  seats?: number;
  /** The highest number on the die. @min 2 @max 6 */
  sides?: number;
  /** How many squares a green square sends a pawn on. @min 1 @max 12 */
  forward?: number;
  /** How many squares a red square sends a pawn back. @min 1 @max 12 */
  back?: number;
  /** Seconds that a hop from one square to the next takes. @min 0.05 @max 1 */
  hop?: number;
  /** Seconds that the computer waits before it rolls. @min 0 @max 3 */
  think?: number;
  /** The cards that a square with a question mark is drawn from: passages of the dialogue "cards". One that is named twice comes twice as often. */
  cards?: readonly string[];
}> {
  /** The middle of every square, and what it does, from the start to the treasure. */
  way: (Vec2 & { does: number })[] = [];
  players: Player[] = [];
  play: Scene | undefined;
  /** Who or what the camera looks at. */
  watched: Vec2 = { x: 0, y: 0 };
  dt = 0;

  onStart(): void {
    const board = world.find('Board')?.tilemap2D;
    if (board) this.way = this.walk(board);
    this.play = this.game();
  }

  onUpdate(dt: number): void {
    this.dt = dt;
    this.play?.next();
    this.lookAtIt();
  }

  // -- the play ----------------------------------------------------------------------------------------------

  *game(): Scene {
    const people = yield* this.title();
    this.seat(people);
    for (let turn = 0; ; turn++) {
      const who = this.players[turn % this.players.length] as Player;
      if (yield* this.turn(who)) return yield* this.won(who);
    }
  }

  /** The title, with the island behind it. Says how many people play. */
  *title(): Scene<number> {
    this.show('title');
    const buttons = world.withTag('button');
    let chosen = 0;
    for (let seconds = 0; ; seconds += this.dt) {
      // The camera goes along the way, to show what there is to see.
      const at = (seconds * 1.2) % this.way.length;
      const [from, to] = [this.way[Math.floor(at)], this.way[Math.min(Math.floor(at) + 1, this.way.length - 1)]];
      if (from && to) this.watched = { x: math.lerp(from.x, to.x, at % 1), y: math.lerp(from.y, to.y, at % 1) };

      buttons.forEach((button, i) => {
        if (input.pointer.over(button)) chosen = i;
        if (button.sprite) button.sprite.frame = i === chosen ? 1 : 0;
      });
      if (input.pressed('next')) chosen = (chosen + 1) % buttons.length;
      const tapped = input.pointer.pressed && buttons.some((button) => input.pointer.over(button));
      if (input.pressed('confirm') || tapped) {
        // The moment of the tap decides about the dice. Without this, every game would be the same one.
        rng.stir(time.tick);
        audio.play('confirm');
        return chosen + 1;
      }
      yield;
    }
  }

  /** Puts the pawns on the start: first the people, then the computer. */
  seat(people: number): void {
    const pawns = world.withTag('pawn');
    const heads = world.withTag('head');
    const seats = math.clamp(Math.max(people, this.props.seats ?? 3), 1, pawns.length);
    for (const [i, pawn] of pawns.entries()) {
      if (i < seats) this.players.push({ pawn, head: heads[i], square: 0, computer: i >= people, tired: false });
      else pawn.destroy();
    }
    this.show('play');
    this.tell();
  }

  /** One turn. True when it ends at the treasure. */
  *turn(who: Player): Scene<boolean> {
    const name = who.pawn.name;
    vars.set('turn', name);
    this.watched = this.placeOf(who);
    if (who.tired) {
      who.tired = false;
      this.say(`${name} is asleep and misses a turn.`);
      yield* this.wait(1.4);
      return false;
    }

    const number = yield* this.roll(who);
    yield* this.go(who, number);
    if (this.atTheEnd(who)) return true;

    // What a square does is done once: a pawn that is sent to another square stays there.
    switch (this.way[who.square]?.does) {
      case FORWARD:
        audio.play('power-up');
        this.say(`The wind is with ${name}: ${this.props.forward ?? 3} squares on!`);
        yield* this.wait(0.5);
        yield* this.go(who, this.props.forward ?? 3);
        break;
      case BACK:
        audio.play('lose');
        this.say(`Oh no! ${name} goes back ${this.props.back ?? 3} squares.`);
        yield* this.wait(0.5);
        yield* this.go(who, -(this.props.back ?? 3));
        break;
      case AGAIN:
        audio.play('magic');
        this.say(`${name} rolls again!`);
        yield* this.wait(0.8);
        return yield* this.turn(who);
      case REST:
        this.say(`${name} falls asleep in the shade.`);
        who.tired = true;
        yield* this.wait(1.2);
        break;
      case CARD:
        if (yield* this.card(who)) return yield* this.turn(who);
        break;
      default:
        yield* this.wait(0.4);
    }
    return this.atTheEnd(who);
  }

  /** A card: a passage of the dialogue "cards". The words set the variables `steps`, `rest` and `again`. True when the player may roll again. */
  *card(who: Player): Scene<boolean> {
    const [talk, cards] = [world.find('Cards')?.dialogue, this.props.cards ?? []];
    if (!talk || cards.length === 0) return false;
    vars.set('who', who.pawn.name);
    vars.set('steps', 0);
    vars.set('rest', false);
    vars.set('again', false);
    // For the cards that can go either way.
    vars.set('lucky', rng.chance(0.5));
    this.say('');
    audio.play('bell');
    talk.play('cards', rng.pick(cards));
    yield;
    while (talk.playing) {
      if (who.computer) yield* this.answer(talk);
      yield;
    }
    this.tell();
    const steps = Number(vars.get('steps'));
    if (steps !== 0) yield* this.go(who, steps);
    who.tired = vars.get('rest') === true;
    return vars.get('again') === true && !this.atTheEnd(who);
  }

  /** The computer reads a card: it needs a moment for the words, and picks anything. */
  *answer(talk: DialogueAccess): Scene {
    const moment = talk.moment;
    if (moment !== 'line' && moment !== 'choice') return;
    yield* this.wait(moment === 'choice' ? 0.8 : 0.5 + talk.line.length * 0.035);
    if (talk.moment !== moment) return;
    if (moment === 'choice') talk.choose(rng.int(talk.choices.length));
    else talk.next();
  }

  *won(who: Player): Scene {
    vars.set('winner', who.pawn.name);
    audio.music('victory');
    this.say('');
    this.show('won');
    this.tell();
    world.find('Chest')?.playSprite('open');
    for (const { pawn } of this.players) pawn.playSprite(pawn.equals(who.pawn) ? 'cheer' : 'sad');
    const at = this.placeOf(who);
    for (let i = 0; i < 60; i++) {
      world.spawn('confetti', { x: at.x + rng.range(-20, 20), y: at.y - 30 });
      if (i % 3 === 0) yield;
    }
    yield* this.wait(1);
    yield* this.tap();
    world.reloadScene();
  }

  // -- the parts of a turn -----------------------------------------------------------------------------------

  *roll(who: Player): Scene<number> {
    const die = world.find('Die');
    if (who.computer) {
      this.say(`${who.pawn.name}'s turn.`);
      yield* this.wait(this.props.think ?? 0.7);
    } else {
      this.say(`${who.pawn.name}, tap to roll!`);
      yield* this.tap();
    }
    die?.playSprite('roll');
    // The die knocks on the table, six times.
    for (let i = 0; i < 6; i++) {
      audio.play('click', { pitch: 0.7 + i * 0.05 });
      yield* this.wait(0.1);
    }
    const number = 1 + rng.int(this.props.sides ?? 6);
    die?.playSprite(`${number}`);
    vars.set('rolled', number);
    this.say(`${who.pawn.name} rolls a ${number}.`);
    yield* this.wait(0.5);
    return number;
  }

  /** Square by square, forward or back, but not further than the treasure and not before the start. */
  *go(who: Player, squares: number): Scene {
    const end = math.clamp(who.square + squares, 0, this.way.length - 1);
    while (who.square !== end) {
      who.square += Math.sign(end - who.square);
      this.watched = this.placeOf(who);
      yield* this.hop(who.pawn, this.watched);
      this.tell();
    }
    who.pawn.playSprite('stand');
  }

  *hop(pawn: Entity, to: Vec2): Scene {
    const me = pawn.transform2D;
    if (!me) return;
    const from = { x: me.x, y: me.y };
    const seconds = this.props.hop ?? 0.28;
    pawn.playSprite('hop');
    for (let part = 0; part < 1; part += this.dt / seconds) {
      me.x = math.lerp(from.x, to.x, part);
      me.y = math.lerp(from.y, to.y, part) - math.sin(part * math.PI) * 12;
      yield;
    }
    me.x = to.x;
    me.y = to.y;
    // Whoever is further down stands in front.
    if (pawn.sprite) pawn.sprite.order = Math.round(to.y);
    pawn.playSprite('land');
    audio.play('step');
    yield* this.wait(0.05);
  }

  *wait(seconds: number): Scene {
    for (let left = seconds; left > 0; left -= this.dt) yield;
  }

  *tap(): Scene {
    do yield;
    while (!input.pressed('confirm') && !input.pointer.pressed);
  }

  // -- what is seen --------------------------------------------------------------------------------------------

  /** An entity with the tag "when-title", "when-play" or "when-won" is only seen then. */
  show(state: 'title' | 'play' | 'won'): void {
    vars.set('state', state);
    for (const one of ['title', 'play', 'won'])
      for (const thing of world.withTag(`when-${one}`)) {
        if (thing.text2D) thing.text2D.visible = one === state;
        if (thing.sprite) thing.sprite.visible = one === state;
      }
  }

  say(words: string): void {
    const [text, panel, die] = [world.find('Message')?.text2D, world.find('Panel')?.sprite, world.find('Die')?.sprite];
    if (text) text.text = words;
    // A card needs the room.
    if (panel) panel.visible = words !== '';
    if (die) die.visible = words !== '';
  }

  /** Shows on the line at the top how far everybody is, and keeps it in a variable for the tests. */
  tell(): void {
    vars.set(
      'squares',
      this.players.map((p) => p.square),
    );
    for (const { head, square } of this.players) {
      if (!head?.transform2D) continue;
      head.transform2D.x = 18 + (square / (this.way.length - 1)) * 208;
      if (head.sprite) head.sprite.visible = vars.get('state') === 'play';
    }
  }

  /** The camera glides to what is watched. It stays on the map by itself: see "Bounds" of its Camera 2D. */
  lookAtIt(): void {
    const camera = world.find('Camera')?.transform2D;
    if (!camera) return;
    const part = Math.min(this.dt * 5, 1);
    camera.x += (this.watched.x - camera.x) * part;
    camera.y += (this.watched.y - camera.y) * part;
  }

  // -- the board -----------------------------------------------------------------------------------------------

  /** Follows the squares from the flag to the cross. */
  walk(board: Tilemap2DAccess): (Vec2 & { does: number })[] {
    const seen = new Set<string>();
    const way: (Vec2 & { does: number })[] = [];
    let at = this.findStart(board);
    let [right, down] = [0, 0];
    while (at) {
      const here: Cell = at;
      const does = board.get(here.column, here.row);
      way.push({ ...board.centerOf(here.column, here.row), does });
      seen.add(`${here.column} ${here.row}`);
      if (does === TREASURE) return way;
      // Straight on if that is possible, otherwise around the corner.
      const next = [
        [right, down],
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ].find(
        ([x, y]) =>
          board.get(here.column + (x as number), here.row + (y as number)) >= 0 && !seen.has(`${here.column + (x as number)} ${here.row + (y as number)}`),
      );
      if (!next) break;
      [right, down] = next as [number, number];
      at = { column: here.column + right, row: here.row + down };
    }
    log.warn(
      way.length === 0
        ? 'The board has no start: paint a square with a flag.'
        : 'The way ends before it comes to a treasure, so the game ends at its last square.',
    );
    return way;
  }

  findStart(board: Tilemap2DAccess): Cell | undefined {
    for (let row = 0; row < 64; row++) for (let column = 0; column < 64; column++) if (board.get(column, row) === START) return { column, row };
    return undefined;
  }

  atTheEnd(who: Player): boolean {
    return who.square === this.way.length - 1;
  }

  /** Where a pawn stands on its square: each has a corner of its own, so that all of them can be seen. */
  placeOf(who: Player): Vec2 {
    const [square, i] = [this.way[who.square] ?? { x: 0, y: 0 }, this.players.indexOf(who)];
    return { x: square.x + (i % 2 === 0 ? -7 : 7), y: square.y + (i < 2 ? 3 : 10) };
  }
}
