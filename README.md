# Ether Games

Ether Games brings together the Wikidata catalogue, licensed homebrew and
ROMs from folders you grant. Vela plays titles in its isolated browser player.
Automatic resume, SRAM and ten manual save-state slots follow the viewer
across devices.

The built-in handheld collection reads Homebrew Hub manifests for Game Boy,
Game Boy Color and Game Boy Advance. The NESdev collection uses the licensed
entries published by NESdev through the same API. The plugin imports metadata
and records each title's developer and licence. It downloads the ROM only
when a viewer starts the game. Concentration Room and Furniture Fight offer
same-screen two-player play.

## Setup

Requires Ether **0.3.30** or later and a Vela client with Games support.
Use the Ether console to configure the library, then open **Games** in Vela
to launch a title.

1. Install the package. Open **Games** in Vela or **Games library** on the
   plugin page to load the enabled catalogues.
2. In **Integrations**, find the Wikidata, Homebrew Hub and NESdev cards
   under **Catalogues**. Set up IGDB and RAWG under **Metadata**. The Games
   plugin's own settings contain the scan schedule.
3. To add local files, grant Games read access to each ROM folder and choose
   **Scan ROM folders** on the plugin page. Arrange ambiguous formats by
   platform, for example `ROMs/nes/` or `ROMs/ps1/`. Keep any required
   firmware alongside the ROM or in `bios/` at the root of the grant.
   Folder scans are manual by default, with daily and weekly options.

Use single-file disc images for PS1 and PC Engine CD. Non-arcade ZIPs must
contain one regular ROM (without extra files). Arcade ZIPs are core-specific
ROM sets and the game filename must match the set name. Firmware and ROMs
are provided by the owner. The first launch prepares the pinned EmulatorJS
release for the chosen core. Subsequent launches reuse the cached files.
Use Vela’s **Play** button to start. If the browser needs an in-frame
activation gesture, the player offers **Continue**.

To use a phone as a controller, open controller pairing in Vela and scan the
QR code with the phone’s camera. The phone connects
directly to a supported TV client or through Ether's scoped relay.
The player on the phone needs no Ether account.

## Licences

Ether Games is MIT-licensed. Each homebrew title keeps its own licence,
which is recorded in the library metadata.

The gameplay flow is inspired by [JellyEmu](https://github.com/Jellyfin-PG/JellyEmu).
[EmulatorJS](https://github.com/EmulatorJS/EmulatorJS/tree/v4.2.3) is licensed
under GPL-3.0. Ether fetches EmulatorJS and the selected core on first play.
The upstream and per-core licences accompany the cached runtime files.

RomM, Playnite, VR, internet NetPlay and threaded cores are outside v1.

## Catalogue artwork and metadata

The original platform illustrations in `assets/platforms/` are Ether Games
artwork under this repository's MIT license. The catalogue uses immutable
copies from this repository.

Licensed Homebrew Hub and NESdev metadata supplies release years, developers,
genres, and known player counts. Game images use the entry's asset license
when supplied. Cover art is stored as a poster, and screenshots are served as
landscape artwork. The 1.1.0 scheduled presentation refresh updates existing
catalogue entries in place.

With provider keys configured, ROM metadata and artwork can come from
[IGDB](https://www.igdb.com/) and [RAWG](https://rawg.io/). IGDB supplies box
covers. RAWG supplies landscape background art and supplementary metadata.

## Discovery and configured sources

[Wikidata](https://www.wikidata.org/wiki/Help:Linked_Data_Interface) supplies
English metadata for all supported platforms without an API key. Opening
Games starts catalogue preparation on first use. Enabled catalogues refresh
weekly thereafter. Folder and homebrew titles appear alongside discovery.

Search finds a game by title or developer, and also by its link or id: a
Wikidata link (`https://www.wikidata.org/wiki/Q…` or `/entity/Q…`), a bare
Wikidata id (`Q…`), a Homebrew Hub link (`https://hh.gbdev.io/game/…`), a
Wikipedia article in any language, an IGDB, MobyGames, RAWG or GameFAQs game
page, a scanned ROM's SHA-1 (indexed at each folder scan), or the plugin's own
ids. A platform's name or short name (`SNES`, `GBA`, `PS1`, `Mega Drive`)
finds that platform. These searches find games already in your library.
Wikipedia, IGDB, MobyGames, RAWG and GameFAQs links ask Wikidata which game
the link names (one request, only while the Wikidata catalogue is on); the
others make no requests.

On Play, Ether searches your configured indexers using the Games category
defaults (1000 and 4000) or your per-indexer category settings in
**Sources → Indexers**. Games selects a supported payload by title and
platform. Ether opens it using your Usenet or debrid policy and caches the
selected bytes in the Games library's media cache. Usenet uses Ether’s NZB
vault. A failed lookup is shown in the title’s availability details, and a
later Play can retry. Opening a title page can warm local assets.

See the [Games player notes](docs/games-play-contract.md) for the runtime
and storage details.
