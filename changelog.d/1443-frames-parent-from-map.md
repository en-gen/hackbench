### Fixed

- Sprite Properties: the frames of a sprite its parent draws (a Hammer Bro on its platform) open without drawing every sprite on the map again. The answer now comes from the map's own sprite reply for the same working copy; on map $006 the request went from about 1.0-1.9 s to 47-95 ms (median 1.7 s to 66 ms; one machine, 14 runs each, two independent measurements).
