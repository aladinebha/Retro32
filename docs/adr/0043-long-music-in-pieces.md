# 0043: Long music is played in pieces, while it loads

- Status: accepted (milestone 3)
- Date: 2026-12-25

## Context

A browser unpacks a sound file as a whole (`decodeAudioData`). That is right for a blow or a bell. A song of three minutes in stereo becomes 46 MB, three songs are more than a phone
gives to a page, and nothing of a song is heard before its last byte has arrived. A published game has neither the memory nor the time.

Three ways were looked at:

| Way | Why not, or why |
|---|---|
| An `<audio>` element | The browser streams by itself. But a loop has a gap and cannot begin again in the middle, the host must answer requests for a part of a file, a service worker in between must too, and phones show the music of the game as a media player on the lock screen |
| WebCodecs | Unpacks frame by frame. Only on pages with HTTPS, so not in a home network, and missing in browsers that are still in use |
| **Small files cut out of the large one** | `decodeAudioData` is everywhere. A frame of an MP3 file and a page of an OGG file say themselves where they begin, so a part of a file is a file, as long as a decoder gets a little of what was before it |

The third way was tried in Chrome before it was built: MP3 (with constant and with changing size of the frames), Vorbis and Opus. What came out of a part was the same as in the whole,
sample by sample, after 6 frames of MP3 at most, after 0.22 seconds of Opus, and from the first sample of Vorbis.

## Decision

1. **A sound file of 20 seconds or more is played in pieces.** The first ones have 1.5 and 3 seconds, so that music is heard soon, all others 6. A voice has 8 seconds ready and unpacks the
   next piece when one is over. Shorter files and recipes are made as a whole, as before.
2. **`sound-parts.ts` knows what is where in a file that is still arriving**, and cuts. A part of an MP3 file begins at least 10 frames and 1 KB earlier than it is needed, one of an OGG file
   0.3 seconds, with the head pages of the file before it.
3. **Two pieces go over into each other within 10 ms in which both hold the same music**, so a part of a sample between them is not heard. Where a loop begins again there is nothing to go
   over: the last sample is followed by the first one of the loop.
4. **The silence that packing puts around an MP3 file is left out**, if the program that made the file has noted it, as LAME and all that use it do. So a long MP3 file loops without a gap.
5. **Where a piece lies is known from its end.** A browser may leave something out at the beginning of what it unpacks. That does no harm while it is less than what the piece has before
   its place. If it is more, or if the browser refuses a part, the file is unpacked as a whole, as before, and the page says what that costs.
6. **When data is missing, the music waits and goes on where it stopped.** It follows the clock of the loudspeaker and not that of the game.
7. **A loop that comes late begins at its beginning**, also a short one. Before, it began where the game was, and the first notes of every song that had to be loaded were lost. Loops that
   began in the same step stay together: one that is ready later begins where the others are. What ends by itself still belongs to what is seen, so it begins where the game is.
8. **Only the music and ambience of the first scene are read before they are wanted**, and long sounds that end by themselves (somebody tells something), one after the other. Other music
   comes when the game wants it, since it is heard soon after, and most players never hear all of it.
9. **The files count in the memory for sounds** (64 MB), with what is unpacked of them. What nobody plays is forgotten first.

## Consequences

- Three minutes of music in stereo take about 8 MB instead of 46: 3 for the file (at 128 kbit a second) and 5 for what is unpacked of it.
- On a line that gives 50 kB a second, music of three minutes was heard about two seconds after its game was opened, with 9 kB of it there.
- A game with several long loops that play at once and are read when they are wanted can hear them begin one after the other; decision 7 keeps them in step.
- Only Chrome was tried. Firefox and Safari have the same functions; if one of them unpacks parts in another way, decision 5 holds.
- A Vorbis piece can lie up to one sample beside its place, since only the setup of the file says how long its packets are. Nobody hears 31 microseconds.
