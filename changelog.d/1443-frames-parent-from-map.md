### Fixed

- Sprite Properties: the frames of a sprite its parent draws (a Hammer Bro on its platform) open without drawing every sprite on the map again. The answer now comes from the map's own sprite reply for the same working copy; on map $006 the request went from about 1.0-1.9 s to 47-95 ms (median 1.7 s to 66 ms; one machine, 14 runs each, two independent measurements).
- Map view: after a hand edit to the project's data banks, a map's sprites and their frames are worked out again instead of showing the answer from before the edit. This covers the map's sprites and their frames only; the block indicators and the collision overlay still show the answer from before the edit until #766.
