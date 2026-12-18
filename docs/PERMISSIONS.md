# Permissions and privacy

## macOS (System Settings → Privacy & Security)

| Permission | Why | When asked |
| --- | --- | --- |
| Screen Recording | Screenshots in desktop control | First capture |
| Device Control and Data Access (**Accessibility** before macOS 27) | Mouse and keyboard control, detecting password fields | When you press Grant |
| Microphone | Voice input | When Voice Input is first used |
| Input Monitoring (may be requested) | Noticing instantly that you moved the mouse | First run of the helper |

When running with `npm start`, macOS may attribute these to the terminal or app that launched Freefall, not to "Freefall". Restart after granting.

**Switched on but still reported missing?** macOS ties the permission to the app's code signature. Builds without a signing certificate get a new signature every time, so an older entry stays switched on but no longer applies. Select Freefall in the list, remove it with **−**, add the current app again and restart it.

## Windows

Allow microphone access for desktop apps. Input cannot reach programs running as administrator or the secure desktop.

## Linux

X11 and `xdotool`. Wayland blocks global input, so desktop control is unavailable there.

## What leaves your computer

| Data | Sent to your AI endpoint? |
| --- | --- |
| Messages you type, and transcripts of what you say | Yes |
| Microphone audio | **Never** |
| Screenshots | Only in desktop control with "Send screenshots" on, when you give an instruction and after each step |
| Change-detection frames | Never |
| API key | Only as the authorisation header to your endpoint; redirects are refused |

The only other network request is the Whisper model download you start yourself (huggingface.co).

Audio is written to a temporary file for the duration of one transcription and then deleted. Screenshots stay in memory. Settings are stored as JSON and the API key separately, encrypted, in the app's user-data folder. If no secure storage exists, the key is kept in memory only.
