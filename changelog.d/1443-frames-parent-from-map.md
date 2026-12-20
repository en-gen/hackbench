### Fixed

- Sprite Properties: the frames of a sprite its parent draws (a Hammer Bro on its platform) open without drawing every sprite on the map again. The answer now comes from the map's own sprite reply for the same working copy; on map $006 the request went from 1.2-1.8 s to 52-74 ms (one machine, 14 runs each).
