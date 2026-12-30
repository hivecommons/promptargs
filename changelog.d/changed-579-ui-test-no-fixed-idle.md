Browser-open tests in `src/ui.test.ts` now exit as soon as the open attempt settles instead of idling a fixed 900 ms per child; `startUI` gains an optional `onBrowserOpenSettled` callback. (#579)
