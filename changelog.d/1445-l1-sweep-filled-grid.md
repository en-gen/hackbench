### Added

- Layer 1 differential: the interpreter-versus-port sweep also runs on filled grids (a page 1 fill and a seeded random fill of page 0 and page 1 tiles), counting only cells that do not already differ on the blank grid, and at the columns with known drift ($80 and $84 at column 8, $49 at columns 10 to 14, $90 at column 14). Each new difference has an allow-list row naming its port fault (#1107, #655); the full filled sweep runs nightly. Test code only: the port faults stay as recorded.
