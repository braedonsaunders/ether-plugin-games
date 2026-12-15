## 1.1.4

- Searching for a platform's name or short name finds that platform: `SNES`, `Super Famicom`, `GBA`, `PS1`, `PSX`, `Mega Drive`, `Genesis`, `TurboGrafx-16`, `arcade` and the like, also with `games` after it. So does its Wikidata id or link.
- Searching for a game's Wikipedia article (any language), IGDB, MobyGames, RAWG or GameFAQs page finds that game. The plugin asks Wikidata which item the link belongs to (one small request, only while the Wikidata catalogue is on), then answers with the games already in your library.
- Searching for a scanned ROM's SHA-1 finds that ROM. ROMs are indexed by SHA-1 at the next folder scan.
- Ether's own search now also matches a game's developer, where IGDB, RAWG or Homebrew Hub supplied one.

## 1.1.3

- Searching for a game's link or id finds that game: a Wikidata link (`wikidata.org/wiki/Q…` or `/entity/Q…`), a bare Wikidata id (`Q…`, every platform the game is on), a Homebrew Hub link (`hh.gbdev.io/game/…`), or the plugin's own ids (`wikidata-<platform>-Q…`, `homebrew-…`, `rom-…`, `platform-…`). Only games already in your library are found; the search makes no requests.

## 1.1.2

- Covers are added when only IGDB or only RAWG has keys. 1.1.1 waited for keys to be saved for both.

## 1.1.1

- Turning on IGDB or RAWG, or changing their keys, now adds covers and descriptions to games already in your library within about 15 minutes. Before, Wikidata titles kept the platform image until the weekly refresh.
