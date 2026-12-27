# Languages and voices

A game is written in one language. Any number of others (up to 32) stand beside it as lists of texts, and the player's browser decides which one is seen
([why it works this way](adr/0059-languages-are-lists-beside-the-game.md)).

## Translating

1. In **Story**, open **Languages** (Alt+L). Say which language the game is written in, and add another one.
2. Select a text, type its translation, and press Ctrl+Enter: that goes to the next one that is open.
3. **Play** starts the game in the language that is selected.

Dialogues, choices, names of characters, texts in scenes, chapters, the page of the published game and the texts of scripts are all in the list. Numbers and signs are not.
`{coins}` in a text is a value of the game and has to stay as it is.

| A text is | Then |
|---|---|
| not translated yet | the player sees the original |
| changed since | the player sees the old translation, and the list says what the words were. Look at it again, or say that it is still right |
| too long | the player sees the original: the game has no room for more |

**A translator needs no editor.** "Save a table for a translator" writes a CSV file for any spreadsheet: `key`, `where`, `who`, `text`, `translation`. Only the last column is to be filled. Bring the table in
again when it comes back. Rows made from words that have changed meanwhile are taken and marked.

Letters that no font of the game has are named. Draw them in the sheet of the font, or take another font. Languages that are written from right to left are not supported yet.

## Texts in scripts

Words that stand in a script cannot be translated. Give them a name instead (command `text.set`):

```ts
import { texts } from 'retro32';
world.find('Message')!.text2D!.text = texts.get('found', { n: 3 }); // "You found {n} coins."
```

What `texts.get` returns is for showing, not for deciding: it differs from player to player, and the rest of the game must not.

## Voices

Every line of a dialogue can have a recording, in every language. In **Languages**, "Save the lines without a recording" writes the list to be read. Name each file after the key of its line,
`hello.a3f2k.wav`, and bring them all in at once: they find their lines. What a recording program adds behind the name does not matter. A line whose recording is missing in a language is heard in the original.

The next lines are got ready while the present one is heard, and only the voices of the language that is played are downloaded.

## In the published game

The page takes the first language of the browser that the game has. The player can pick another one on the title page, and it is remembered. "Publish" says what is still missing, and publishes anyway.
Replays and saved games are the same in every language.
