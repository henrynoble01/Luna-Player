# Luna Player: Windows Video Player Plan

## 1. Product direction

Luna Player should be an offline-first Windows media library and video player with an experience inspired by MX Player:

- Browse local folders and media files.
- Switch between list and grid layouts.
- Adjust thumbnail size and density.
- Play supported videos in a dedicated player view.
- Remember where each video stopped and resume from that position.
- Track recently played and unfinished videos.
- Restore the last opened folder after restarting the app.
- Work well with large folders, removable drives, and normal Windows file paths.

The existing project is currently the default Tauri 2 + React + TypeScript starter. Keep that stack, but move filesystem, media, persistence, and Windows integration into the Rust backend.

## 2. Initial assumptions

The first release should target:

- Windows 10 and Windows 11, primarily x64.
- Local files and folders only.
- No account, cloud synchronization, DRM, or streaming in the MVP.
- Local-only playback history for privacy.
- Video browsing as the primary use case.
- Optional image browsing later using the same media-item model.

## 3. Core user experience

### Home screen

The home screen should contain:

- Continue Watching
- Recently Played
- Last Opened Folder
- Open Folder
- Open File
- A first-run welcome state when no folder has been selected

### Folder browser

The browser should provide:

- Sidebar: Home, Videos, Folders, History, Settings
- Breadcrumb navigation
- Back and up-folder actions
- Folder cards
- Video cards with thumbnails
- Optional image cards
- Search within the current folder
- Sorting by name, date, size, duration, or type
- Ascending and descending sort order
- List view
- Grid view
- Thumbnail-size/density control

Recommended density options:

- Compact
- Comfortable
- Large thumbnails

The selected view, density, sorting, and last folder should persist between sessions.

### Player screen

The first player should include:

- Play and pause
- Seek bar
- Current time and duration
- Five- or ten-second skip controls
- Volume and mute
- Fullscreen
- Playback speed
- Next and previous video
- Video title and folder path
- Basic keyboard controls
- Resume prompt for unfinished videos

Later features may include audio-track selection, subtitle-track selection, aspect-ratio controls, rotation, repeat, shuffle, screenshots, and video filters.

## 4. Technical architecture

    React interface
      - browser views
      - player controls
      - history and settings
              |
              | Tauri commands and events
              v
    Rust application layer
      - filesystem access
      - scanner and metadata
      - thumbnail cache
      - SQLite persistence
      - playback manager
              |
              v
    Native playback engine
      - libmpv or libVLC
      - Windows rendering surface

### Frontend responsibilities

React and TypeScript should own:

- Application shell and navigation
- List and grid rendering
- Search, sorting, filtering, and density controls
- Player controls and overlays
- Settings screens
- Local UI state

Suggested structure:

    src/
      app/
        AppShell.tsx
        navigationPaths.ts
      components/
        Sidebar.tsx
        Toolbar.tsx
        Breadcrumbs.tsx
        ViewToggle.tsx
        DensitySlider.tsx
      features/
        library/
        player/
        history/
        settings/
      services/
        tauriApi.ts
      types/
        media.ts
        playback.ts

### Rust responsibilities

Rust should own:

- Folder and file enumeration
- Path validation and normalization
- Media metadata extraction
- Thumbnail generation
- SQLite access
- Playback engine lifecycle
- Playback history updates
- File watching
- Windows-specific integrations

Suggested backend structure:

    src-tauri/src/
      lib.rs
      commands/
        library.rs
        playback.rs
        settings.rs
      library/
        scanner.rs
        metadata.rs
        thumbnails.rs
      player/
        engine.rs
        mpv.rs
        vlc.rs
      database/
        mod.rs
        migrations.rs
      windows/
        file_associations.rs
        drag_drop.rs

## 5. Playback-engine strategy

Do not make the final product dependent only on the browser's HTML video element. It is useful for quickly validating the interface, but an MX Player-like product will eventually need broad container/codec support, subtitles, audio tracks, seeking, and hardware acceleration.

Create a playback abstraction:

    PlaybackEngine
      open(path)
      play()
      pause()
      seek(position)
      setVolume(value)
      setSpeed(value)
      selectAudioTrack(id)
      selectSubtitleTrack(id)
      getState()
      close()

Run an early technical spike comparing:

1. HTML5/WebView2 playback
2. libmpv
3. libVLC

libmpv should be tested first because its documentation recommends libmpv when mpv is used as the playback backend for a different application: [mpv manual](https://mpv.io/manual/stable/).

The native engine should be controlled from Rust. React should receive typed playback events such as:

- loaded
- playing
- paused
- time_updated
- buffering
- ended
- tracks_changed
- error

The spike must verify that native video rendering can appear inside or alongside the Tauri window while React controls remain responsive. This is the largest technical risk in the project.

WebView2 local file URLs have limitations around origins, paths, and local resources. The production design should keep filesystem access in Rust and avoid exposing arbitrary local paths directly to the frontend: [WebView2 local content guidance](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/working-with-local-content).

## 6. File browsing and thumbnails

### Initial formats

Start with filters for:

    mp4, mkv, avi, mov, webm, m4v, wmv, ts, m2ts, 3gp

The playback engine, rather than the extension alone, should determine whether a file is playable.

Potential image formats:

    jpg, jpeg, png, webp, gif, bmp

Potential subtitle formats:

    srt, ass, ssa, vtt

### Folder scanning

Start with non-recursive browsing:

1. User selects a folder.
2. Rust lists its immediate children.
3. Folders appear first.
4. Supported media files appear after folders.
5. Metadata and thumbnails load lazily.

Recursive library scanning can be added later as a background job with progress and cancellation.

For large directories:

- Use virtualized list/grid rendering.
- Never block the UI during scanning.
- Generate metadata in a background worker.
- Show placeholders while thumbnails are loading.
- Cache directory results in SQLite.

### Thumbnail cache

Thumbnail generation should be asynchronous:

1. Render a placeholder.
2. Request a thumbnail from Rust.
3. Generate one representative frame.
4. Store it in the application cache.
5. Return the cached asset to React.

Cache thumbnails by media fingerprint and requested size. Add an LRU cleanup policy so the cache cannot grow without limit.

If image viewing is required, add a later image viewer with zoom, fit-to-window, rotate, and next/previous navigation.

## 7. Resume playback and history

### Media identity

Identify a file using:

- Canonical absolute path
- File size
- Last modified timestamp

Later, add a lightweight content signature to recognize a file that has moved or been renamed.

### Playback-state saving

Save the current position:

- Every 2–5 seconds while playing
- Immediately after pause
- Immediately after seeking
- When playback ends
- When the player closes
- During normal application shutdown

Writes should be debounced to avoid writing to the database on every frame.

### Resume behavior

When opening a video:

- No saved position: start normally.
- Saved position greater than approximately 10 seconds: show Resume and Start Over.
- Position near the end: mark the video completed and start from the beginning next time.
- File size or modified timestamp changed: discard the old resume position.

Suggested completion threshold: the final 30–60 seconds or approximately 95% of the video, whichever is more appropriate for the media length.

### History behavior

The History screen should show:

- Recently played videos
- Last played time
- Progress percentage
- Continue button
- Remove from history
- Clear all history
- Optional play count

Keep current resume state separate from historical play sessions.

## 8. Database model

### media_items

    id
    canonical_path
    file_name
    extension
    media_type
    size_bytes
    modified_at
    duration_ms
    width
    height
    thumbnail_key
    available
    updated_at

### playback_state

    media_id
    position_ms
    duration_ms
    completed
    last_played_at
    play_count
    last_audio_track
    last_subtitle_track

### play_sessions

    id
    media_id
    started_at
    ended_at
    last_position_ms
    completed

### app_settings

    last_folder
    last_opened_media
    view_mode
    thumbnail_size
    sort_field
    sort_direction
    theme

Use database migrations from the first implementation so future versions can safely add fields.

## 9. Tauri and Windows integration

Use the Tauri Dialog plugin for native file and folder pickers. It supports Windows and returns filesystem paths: [Tauri Dialog plugin documentation](https://v2.tauri.app/plugin/dialog/).

All actual filesystem access should remain in Rust. The frontend should call typed commands such as:

    choose_folder()
    list_directory(path, options)
    read_media_metadata(path)
    get_thumbnail(media_id, size)
    get_resume_state(media_id)
    save_playback_state(state)
    get_home_sections()
    save_preferences(settings)

Add events for:

- Scan progress
- Metadata completion
- Thumbnail completion
- Playback state changes
- Playback errors

Windows-specific features:

- Explorer drag and drop
- Open With/file associations
- Command-line file opening
- Single-instance behavior
- Passing a second file to the existing window
- Open Containing Folder
- Fullscreen
- High-DPI scaling
- Dark/light theme
- Removable drives
- UNC/network paths
- Access-denied and missing-drive recovery
- Window size and position restoration

The current Tauri configuration has a null CSP and a basic 800×600 window. Set a restrictive CSP and redesign the window before release.

Before distribution:

- Produce an MSI or NSIS installer.
- Bundle the selected playback engine and required DLLs.
- Test on a clean Windows machine.
- Verify WebView2 runtime behavior.
- Code-sign the executable and installer.
- Review codec and playback-engine licensing.

## 10. Delivery phases

### Phase 0: technical spike

Deliverables:

- Windows target definition
- Test media corpus
- HTML5/libmpv/libVLC comparison
- Native rendering test
- MP4/MKV/AVI seeking test
- Thumbnail-generation test
- SQLite decision
- Licensing and packaging notes

Exit condition: the selected engine can open, seek, pause, resize, and close reliably.

### Phase 1: application shell

Deliverables:

- Replace the default starter screen
- Add sidebar, toolbar, breadcrumbs, and empty states
- Add dark player surface
- Add view-mode and density controls
- Add keyboard-navigation foundation

Exit condition: the UI works with mock media data.

### Phase 2: folder browser

Deliverables:

- Native folder picker
- Rust directory-listing command
- Breadcrumb navigation
- Folder and media models
- List view
- Grid view
- Thumbnail-size slider
- Sorting and filtering
- Loading and error states

Exit condition: users can browse real files smoothly.

### Phase 3: playback

Deliverables:

- Native playback engine
- Play, pause, seek, volume, and fullscreen
- Next and previous video
- Playback errors
- Basic audio/subtitle support where available
- Player keyboard shortcuts

Exit condition: users can play supported files without leaving the app.

### Phase 4: persistence and history

Deliverables:

- SQLite schema and migrations
- Resume-position saving
- Resume prompt
- Continue Watching
- Recently Played
- Last-folder restoration
- Saved UI preferences

Exit condition: closing and reopening the app restores folder and playback progress correctly.

### Phase 5: Windows polish

Deliverables:

- Drag and drop
- File associations
- Single-instance behavior
- Window-state restoration
- Native error dialogs
- Removable and network-drive handling
- Installer
- Bundled native dependencies

Exit condition: clean installation works on a separate Windows machine.

### Phase 6: beta quality

Deliverables:

- Performance profiling
- Crash/error logging
- Accessibility review
- High-DPI and multi-monitor testing
- Database migration tests
- Media compatibility testing
- Release documentation

## 11. MVP scope

### Include

- Folder browsing
- List and grid views
- Thumbnail-size control
- Sorting
- Video playback
- Resume playback
- Continue Watching
- Recently Played
- Last opened folder
- Basic keyboard controls
- Windows installer

### Defer

- Drive-wide indexing
- Playlists and favorites
- Subtitle downloading
- Streaming
- Chromecast/DLNA
- Cloud sync
- Equalizer
- Advanced video filters
- Online metadata downloads
- Multi-window playback

## 12. Testing plan

### Automated tests

Rust tests:

- Path normalization
- File identity
- Resume thresholds
- Completion logic
- Database migrations
- History ordering
- Missing-file handling

React tests:

- List/grid switching
- Density slider
- Sorting
- Resume prompt
- Keyboard shortcuts
- Empty and error states

### Windows manual tests

Test:

- MP4, MKV, AVI, MOV, and WebM
- Short and very long videos
- 4K files
- Large files
- Unicode filenames
- External subtitles
- Missing and disconnected drives
- Network shares
- Access-denied folders
- Sleep/wake
- Crash and relaunch
- Fullscreen and multi-monitor use
- Windows scaling at 100%, 125%, 150%, and 200%

Suggested targets:

- Cached folders open in under one second.
- The UI remains responsive with thousands of files.
- Thumbnail generation never blocks navigation.
- Resume position is saved within a few seconds of the latest playback position.
- Player controls remain responsive during playback.

## 13. Immediate implementation order

1. Replace the starter UI with the Luna Player shell.
2. Add the native folder dialog and Rust directory-listing command.
3. Build list/grid views using mock media data.
4. Complete the native playback-engine spike.
5. Add SQLite and resume-state persistence.
6. Add thumbnail generation and caching.
7. Add Windows integration and packaging.
8. Run media compatibility and performance testing.

The playback-engine spike should happen before deep player-interface work because native rendering and codec support are the largest technical risks.
