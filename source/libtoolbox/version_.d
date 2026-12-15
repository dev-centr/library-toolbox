/// One version truth for `--version`, `/v1/engine`, and About, read at build time from the root
/// VERSION file (the primary version source; scripts/stamp-version.ps1 copies it everywhere else).
module libtoolbox.version_;

import std.string : strip;

enum string appVersion = import("VERSION").strip;
enum string appName = "Library Toolbox";
