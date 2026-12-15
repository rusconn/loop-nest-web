# LoopNest Web

A web-based music player.\
Inspired by [LoopMusicPlayer-Web](https://github.com/Mr-Ojii/LoopMusicPlayer-Web).

This player is primarily designed for PC game music. It addresses the issue where music files from games sound different when played in standard players compared to in-game playback.

## Features

- Looping
  - Supports Ogg loop tags (LOOPSTART, LOOPLENGTH, LOOPEND)
  - Loops the entire music file if there are no loop tags
- Music pitch adjustment
- Automatic saving of:
  - Volume level
  - Playback pitch
- Control music playing from OS

## Known issues

- Music playback starts slowly
- Memory usage is proportional to the length of the music
- non-Chromium browsers can't control music playing from OS
  - [Let an audible AudioContext activate a media session](https://github.com/w3c/mediasession/pull/381)
