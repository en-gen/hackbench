### Fixed

- Setting a value to what it already has no longer adds an undo step or ends the redo history (#1441): an edit whose bytes equal the current ones (after its mask; for a GFX save, when the re-encode writes the same bytes) writes nothing and moves nothing on disk. Palette and Map16 reply with the sheet as it stands; a GFX save of unchanged pixels says nothing changed.
- After the app's own edit, undo or redo, the next read no longer re-reads every layer file for 2 seconds (#1442), and a re-read parses each layer file once; the redo duplicate check compares against the same read. A change made outside the app right after is still picked up. Unit tests on synthetic projects, one machine.
