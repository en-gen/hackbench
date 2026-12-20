### Changed

- The map view no longer draws a repeating Layer 2 (background) image over itself on a vertical map (#1444): each 8-pixel run of a plane is drawn once, by the last row to reach it, so map $0F7 draws 351 row copies instead of 5408. The replies are byte-identical on all 488 vanilla maps (18679 screens); $0F7's 26 screens went from about 1.4 s to about 0.135 s (median of 10 runs each, two sessions, one machine with other agents running).
