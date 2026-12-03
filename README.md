# Ether Games

Ether Games imports owner-supplied ROMs from granted folders. It organizes
titles by platform and optionally looks up descriptions and artwork through
IGDB and RAWG. Vela plays titles in its isolated browser player. SRAM and ten
save-state slots follow the viewer from device to device.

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

1. Install the package and grant read access to each ROM folder under Plugins.
2. Arrange ambiguous formats by platform, for example
   `ROMs/nes/`, `ROMs/ps1/`, `ROMs/fbneo/` and `ROMs/mame2003plus/`.
   Place owner-supplied firmware in the system folder alongside its ROM,
   or in `bios/` at the root of the grant.
3. Optionally enter Twitch client credentials (for IGDB) and a RAWG API
   key in plugin settings. The scan can run without them.
4. Open **ROM library** on the plugin page. Choose a homebrew collection to
   add licensed titles, or choose **Scan ROM folders** for your own files.
   The default schedule is manual. The owner can opt in to daily or weekly scans.

Use single-file disc images for PS1 and PC Engine CD. Non-arcade ZIPs must
contain one regular ROM (without extra files). Arcade ZIPs are core-specific
ROM sets and the game filename must match the set name. Firmware and ROMs
are provided by the owner. The first launch prepares the pinned EmulatorJS
release for the chosen core. Subsequent launches reuse the cached files.
In a browser, choose **Start Game** inside the player to begin emulation.

Plex, Jellyfin, and Emby publish the library with browse-only photo
presentations. Vela uses the game and system roles. To use a phone as a controller, open the controller pairing screen in
Vela and scan the QR code with the phone's camera. The phone connects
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

Choose a discovery platform in Games settings, then run **Import discovery
catalogue** on the plugin page. This imports English catalogue metadata from
[Wikidata](https://www.wikidata.org/wiki/Help:Linked_Data_Interface) without an
API key. The existing optional IGDB settings add platform-matched descriptions
and covers. Imported entries appear beside folder and homebrew titles.

On Play, Ether searches the owner's configured indexers in the
[Newznab Console categories](https://newznab.readthedocs.io/en/latest/misc/api.html#predefined-categories).
Games matches a supported payload by title and platform, then Ether opens it
using the owner's current Usenet or debrid policy. Usenet uses the NZB vault.
A matching file inside a supported archive is selected by its exact path.
Ether caches the selected bytes in the Games library's media cache. Watching
a title page can warm local assets only.
