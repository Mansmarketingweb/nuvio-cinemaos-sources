# CinemaOS Sources (Fixed) for Nuvio TV

A Nuvio QuickJS source repository based on CinemaOS.

## What is changed

- HDHub now resolves **HubCloud / HubDrive / VCloud / FastDL** pages to direct
  FSL, PixelDrain, Download File and 10Gbps links instead of discarding them.
- Wing uses a head-only Range probe and keeps a bounded set of candidates when
  CDN probes are rejected.
- Movy keeps its shard results even when the old pre-verification probe fails.
- MovieBox and Movy use the current `cinemaos.in` TMDB proxy with `cinemaos.tech`
  fallback.
- Anime scrapers are copied from the current CinemaOS repository.

## Install in Nuvio

1. Open Nuvio TV -> Settings -> Plugins.
2. Add this raw manifest URL:

   `https://raw.githubusercontent.com/Mansmarketingweb/nuvio-cinemaos-sources/main/manifest.json`

3. Disable the old `CinemaOS Sources` repository.
4. Refresh the new repository.

## Test titles

- Training Day (2001) - TMDB `2034`, IMDb `tt0139654`
- The Matrix - TMDB `603`
- Fight Club - TMDB `550`

## Notes

The plugin runs inside Nuvio's Tizen QuickJS host. It does not use a local
service. Sources are returned directly to Nuvio; playback uses the TV's normal
player and playback proxy.
