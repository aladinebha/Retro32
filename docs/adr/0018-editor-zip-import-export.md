# ADR 0018: A project leaves and enters the browser as a ZIP file that the editor writes and reads itself, and reads as hostile

- **Status:** accepted (Phase 5, slice E8)
- **Date:** 2026-12-21
- **Deciders:** implementing agent, within the approved plan
- Since milestone 1 a project has a file for each scene ([ADR 0032](0032-a-project-in-many-files.md)) and the limits are 320 MiB for the archive, 18 MiB for a file and 320 MiB unpacked ([ADR 0033](0033-pictures-are-stored-by-what-they-hold.md)).

## Context

A project in the editor lives in the browser's private storage (OPFS, or IndexedDB). That is invisible to the person: they cannot back it
up, move it to another browser or computer, send it to a friend, or open it with the command line. The master prompt asks the editor to
"support project import/export as ZIP" and to "validate paths and archive sizes to prevent traversal and decompression abuse"; its security
section lists "ZIP extraction blocks path traversal and archive bombs", and its tests list "ZIP traversal and oversized archive tests".

A ZIP file that comes in is a file from anywhere, so it is the one place where the editor takes bytes it did not make. What a project is is
small and simple (a few text files: `project.json`, `scripts/`, `replays/`, `tests/`), so the ZIP support it needs is small too.

## Decision

- **We write and read ZIP ourselves** (`editor/src/zip.ts`, about 500 lines) and add no dependency. The writer emits stored or deflated entries
  (deflate through the browser's `CompressionStream('deflate-raw')`, stored when that does not make the entry smaller or the browser has no
  such stream), UTF-8 names, CRC-32, no extra fields, no ZIP64, no encryption, Unix mode `rw-r--r--`. It is deterministic: the same files and
  date are the same bytes. The reader reads the same and nothing else.
- **The reader treats every byte as hostile.** It finds the end record and refuses an archive that has two, which is how a second archive is
  hidden in the comment of the first. (A second end record counts when its comment reaches the end of the file, and also when it stops
  short of it but its own fields make sense: one disk, the same number of files on it as in all, a list of files that ends before it. Four
  bytes that merely look like the signature are not enough; the independent review found that the first version of this check missed the
  second kind.) Then it reads the whole list of files, checks each local header against the list, and only then unpacks. It refuses, with a
  sentence that names the file and the reason:
  - a name that is absolute, has a drive letter, a backslash, a colon or other characters some systems forbid, a `.` or `..` part, an empty
    part, a part ending in a dot or a space, control or text-direction characters, invalid UTF-8, more than 200 bytes or 8 parts;
  - the same name twice, names that differ only in letter case or in Unicode form, a name that is a file and also a folder;
  - an archive over 32 MiB, over 2,000 entries, a file over 16 MiB or a total over 64 MiB when unpacked, and a file of 1 MiB or more that is
    more than 500 times bigger than its packed bytes (all of these are decided from the list of files, before anything is unpacked);
  - entries whose bytes overlap (the construction that makes a small archive unpack to gigabytes; two entries that share bytes are refused
    from the list alone, before either is unpacked), a local header that names another file or uses another method than the list does, data
    that lies outside the archive, a list that does not end where the end record says;
  - ZIP64, encryption, several disks, methods other than stored and deflate, links and special files (Unix mode bits), folders with data;
  - a file that unpacks to more bytes than it said (unpacking stops at that size, so a file that lies can not take more memory than it
    declared) or fewer, and a file whose CRC-32 is not the one in the list.
  Nothing partial is returned: one problem refuses the whole archive.
- **What a project may hold is checked on the way in as well, before the first write.** A project's own limits (600 files besides
  `project.json`, 1 MiB each, 8 MiB in all, 4 MiB for `project.json`, the engine's 256 scenes, 10,000 entities in a scene, 1,024 assets, 64
  prefabs) are the engine's own; the review found that the editor accepted a project the game then could not load, and that an archive with
  more files than a project may hold was only noticed while it was being written to storage. Both are now refused up front, with the
  sentence for the limit, and nothing is written.
- **A project's ZIP file is exactly its files**, `project.json` first and then the others by path, so that unpacking it gives a folder the
  command line opens. On the way in, the editor takes the project out of a single wrapping folder (what "compress this folder" makes) and leaves
  out the files an operating system adds (`__MACOSX/`, `.DS_Store`, `Thumbs.db`, `desktop.ini`), and says so in a message. Anything else that a
  project may not hold (`fileKind`) refuses the import and is named; text that is not valid UTF-8 refuses it too (a file that would come back
  changed when saved is not loaded).
- **An imported project is held to more than one that was made here.** A project in the library that opens with problems opens, so that it can
  be repaired. A project from a ZIP file that opens with problems is not imported: it is removed again and the first problem is shown.
- **The import reads the file after one check of its size** (a file over 32 MiB is refused without being read), then does everything in memory,
  then makes the library entry and opens the project through the same path as a copied sample (`project.open`: schema, rules, duplicate keys).
  An import that fails leaves nothing in storage, and a project that is open stays open when the file is refused as a ZIP file or as a
  project.
- **Download is a blob and an anchor**, nothing else: no request, no sharing. It is on each card in the library and on the project's page in the
  inspector (on a phone, the Inspector sheet). A project that is open is saved first, so that what is downloaded is what the editor shows; a save
  that the person does not approve is no download. The file is named after the project.
- **Importing is a button in the library** (an icon alone on a phone, to leave room for New project), a hidden file input behind it.
- **A save is finished when the library knows about it.** The check for this slice found that `BrowserStore` called its `onSaved` without
  waiting, so a list read right after a save, and so the name of a download, could still be the old one. `onSaved` may now return a promise,
  the save waits for it, and a failure there is a warning that does not undo the save.

## Alternatives considered

1. **A ZIP library (fflate, JSZip, zip.js).** All are permissively licensed and fine writers. But none of them gives the checks above (paths,
   limits, overlapping entries, the two ends, links, the file/folder clash): they would be written around the library, and the library's own
   parser would be one more thing to review as hostile-input code. What the editor needs fits in a few hundred lines that have unit tests for
   each refusal, so the dependency would buy little.
2. **A JSON file instead of a ZIP file.** Simpler, but the master prompt asks for ZIP, ordinary tools open ZIP files, and assets that are not
   text will need a container.
3. **The File System Access API (a save dialog, a folder).** Chrome only; a download works everywhere.
4. **The share sheet on phones.** It could be added next to the download later; it needs a person and a phone to be judged, and nothing here has
   either.
5. **Repair a ZIP file that is slightly wrong** (convert backslashes, accept CP437 names, skip bad entries). Each repair is a way to read a name
   differently from another tool. The reader refuses and says why; the person can make the ZIP file again.

## Consequences

- A person can back up, move and share a project, and the command line can open what they download. A project from the command line can be
  zipped and imported.
- Projects are text today, so the archive is too. When the asset pipeline brings pictures and models, the file rules (`fileKind`), the limits and
  the `decodeUtf8` step change together; the reader already returns bytes.
- ZIP files that the reader refuses on purpose: ZIP64, encrypted, split, other compression, links, archives with data in front
  (self-extracting), backslash names (some old Windows tools write them) and names that are not valid UTF-8. Sizes and checksums are read from the
  list at the end of the archive, never from a local header, so entries written with a data descriptor are read like any other.
- Reading a compressed entry needs `DecompressionStream('deflate-raw')` (Chrome 103, Firefox 113, Safari 16.4 and later, from their
  documentation; only Chrome was run). Without it, stored entries still open and compressed ones say so.
- Chrome lets a page save one file by itself and asks the person before a second one that is not tied to a click; in headless Chrome driven by
  DevTools the second download of a page was dropped without a word. A person's clicks are clicks, but this was not verified with a person.
- The editor bundle grew by 16.8 KB (`editor.js` 521,141 to 537,924 bytes before gzip), most of it the reader and writer.

## As built (slice E8, ZIP)

- Files (all in `editor/src/`): `zip.ts` (CRC-32, `checkZipPath`, `writeZip`, `readZip`, `ZipError` with a `problem` kind, `ZIP_LIMITS`),
  `project-zip.ts` (`zipProject`, `unzipProject`, `zipFileName`, `tooBigToRead`), `download.ts` (`saveAs`, `downloadProject`); changed:
  `app-state.ts` (`importZip`, `exportZip`, and `close()` shown in one step), `library-screen.tsx` (Import ZIP, a Download button on each card),
  `inspector.tsx` and `editor-screen.tsx` (Download ZIP on the project's page), `icons.tsx`, `styles.css`, `storage/browser-store.ts` and
  `storage/library.ts` (the save waits for the library entry).
- Unit tests, 39 new (655 in all when this slice was done; the independent review's fixes added more, see ADR 0021): `zip` 23 (round trips with text, binary and empty files; deflate by another tool; every refusal above, one
  test per family, with archives built byte by byte so that each field can be wrong; no result when any entry is bad), `project-zip` 10 (all
  seven sample projects go out and come back byte for byte, a byte order mark and CRLF survive, a wrapper folder, OS files, files a project may not
  hold, text that is not UTF-8, JSON that is not a project, a missing kind or name), `app-state` 6 (export then import opens with no problems; an
  open project is saved first; refusals leave the library and the open project alone; an invalid project leaves nothing behind; a save is finished
  when the library knows), plus the earlier one for `close()`.
- Checked in Chrome (`pnpm editor:check --only zip`, 35 rows when this slice was done and 43 now, headless Chrome 158, a scripted person, not a
  human): a download from the library
  card and from the project's page; the file starts and ends like a ZIP file; **`unzip -t` finds no errors**, lists `project.json` first and the
  rest by path, and **every file it unpacks equals, byte for byte, what the editor stores**; **Python's `zipfile`** tests every CRC and sees the same
  names; the file chooser imports it as a new project with the same 83 entities and a message, and **all seven files of the copy equal the
  original's**; a ZIP file made by Python with the project in a folder and with `__MACOSX` and `.DS_Store` imports, and the person is told what
  was left out; an in-editor download after a rename that was not yet saved has the new name inside and in its file name; twenty hostile
  files made by a separate writer (a name that climbs out, an absolute name, backslashes, a 20 MiB and an 8 MiB file of zeros packed into about
  20 and 8 KB, a 4 MiB file that says it is 100 bytes, a link, an encrypted entry, two names that differ in case, a file a project may not
  have, a `project.json` that is not a project, a text file called `.zip`, an empty file, an archive with its end cut off, a 40 MiB file,
  and, added after the review, a second archive hidden in the comment, a file whose checksum is wrong, two entries that share bytes, 601 files
  where a project holds 600, and a scene of 10,001 entities where the engine loads 10,000) are each refused with the right sentence (the
  time of each is in the report; none was near the 3 s the check allows), and the browser's storage holds the same three project folders afterwards; at 390 by 844
  with touch events: the library with Import, New project and the card buttons fits, every button is at least 44 CSS pixels, a tap downloads a
  file that `unzip` accepts, a tap on Import with the file chosen opens the project, and the Inspector sheet's Download ZIP is 158 by 44 pixels and
  works; a clean console in every run.
- **Not checked**: a real phone or tablet (iOS Safari shows a downloaded blob in a viewer or a share sheet, and may not save a ZIP file the way
  Chrome does), any browser but Chrome 158, a native file chooser (the check answers Chrome's chooser through DevTools), more than one download
  from the same page in a row (see the consequences), ZIP files of gigabytes or built to unpack into gigabytes (the largest given to the browser
  was 40 MiB; every limit is also covered by unit tests, and the browser sees one file of each kind that is refused, not each limit), names with letters outside ASCII in a project's name (the file
  name keeps only letters and digits of the Latin alphabet, and falls back to `project.zip`), and import into a library that already holds a
  project of the same name (it makes a second one).
