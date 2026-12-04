# LoopNest Web

A web-based music player.\
Inspired by [LoopMusicPlayer-Web](https://github.com/Mr-Ojii/LoopMusicPlayer-Web).

This player is primarily designed for PC game music. It addresses the issue where music files from games sound different when played in standard players compared to in-game playback.

## Features

- Looping
  - Supports Ogg loop tags (LOOPSTART, LOOPLENGTH, LOOPEND)
  - Loops the entire music file if there are no loop tags
- Music tempo adjustment
- Automatic saving of:
  - Volume level
  - Playback tempo
- Control music playing from OS

## Known issues

- Music playback starts slowly
- Memory usage is proportional to the length of the music
- Noise may be heard when resuming playback or switching tracks in some browsers (e.g. Safari, Chrome on Android)
  - [WebKit Bug 333954](https://bugs.webkit.org/show_bug.cgi?id=333954)
- non-Chromium browsers can't control music playing from OS
  - [Let an audible AudioContext activate a media session](https://github.com/w3c/mediasession/pull/381)
