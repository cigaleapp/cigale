# Changelog

All notable changes to this project will be documented in this file, on a monthly basis, with a consistent, simple format: month/year heading > type of change heading > list of changes.

## December 2026

### Performance Improvements

- External enum options & new options generation (#2310)

### Bug Fixes

- Fix download of update bundles on mobile app

### Data Updates

- Bump protocol version of protocols/insecta.cigaleprotocol.yaml
- Keep original filenames & group by observation for zip exports (#2230)
- Mark current protocols as old and deprecated

## November 2026

### Improvements

- Time-out file uploads after 1min for ecosignal
- Use server name instead of domain in account lists when possible

### Bug Fixes

- Fix i18n transform pipeline and plural crash after SvelteKit v3 bump
- Fix log for setup-dev-env script
- Fix modals
- Fix remaining E2E test failures after SvelteKit v3 bump
- Fix safeJSONParse import in E2E tests
- Fix use of $app/navigation:pushState
- Fix wuchale runtime not injected for files with only nested strings
- Reuse the swarpc client across layout loads to fix stuck detection

### Translation Updates

- Refresh translation files

## October 2026

### Improvements

- Allow disabling WebGPU
- Charts in results page (#2094)
- Export as DarwinCore Archive (#2251)
- Remove footer actions from session cards
- Send corrections to beacon server (#2231)
- Show 100% in metadata confidence values when it's not manual

### Bug Fixes

- Don't try to get session's protocol if sessionId not set in storeMetadataValue()
- Fix media uploaded then downloaded from EcoSignal never getting crop-analyzed (#2223)
- Fix metadata changes not storing beamup corrections when the metadata is imported from a protocol without beamup configured
- Make WebGPU inference per-model opt-in
- Strip CR/LF from native code version when building update.json

### Data Updates

- Add Data Terra ecosignal instance to protocols
- Bump protocol version of protocols/insecta.cigaleprotocol.yaml
- Bump protocol version of protocols/insecta.cigaleprotocol.yaml [ci skip]

### Translation Updates

- Refresh translation files

## September 2026

### Improvements

- Add show/hide toggle for password field when adding accounts
- Add time input for date metadata (Closes #1562)
- Allow protocols to specify hardware reqs for neural models (#2217)
- Implement EcoSignal accounts (#2164)
- Implement custom (user) neural networks (#2135)
- Implement filtering by protocol & pagination for remote session list (#2190)
- Indicate metadata that can be filled by capture mode
- Keep screen awake while camera timer is running
- Maybe fix button all white when importing from camera
- Show import more photos button instead of enter capture mode when mobile navbar has capture mode

### Bug Fixes

- Clamp crop boxes at metadata store time (Closes #2187) (#2212)
- Fix HTTP inferences
- Fix binary storage on Android (#2128)
- Fix protocol registry import
- Fix registry generation
- Fix translatables replaced with empty strings in non-(app) routes
- Preserve cascaded metadata confidence when merging observations (#2133)
- Prevent database fatal error by preventing null-value metadata writes
- Properly handle normalized-output detection models
- Recreate old registry.json

### Data Updates

- Add names & logos to protocol registry
- Add opportunistic protocol
- Add versions to protocols in registry
- Bump protocol version of protocols/entomoscope.cigaleprotocol.yaml [ci skip]
- Bump protocol version of protocols/insecta.cigaleprotocol.yaml [ci skip]
- Fix model output for YOLO of Entomoscope
- Fix shadow temperature constraint for INSECTA
- Regenerate example protocols

### Translation Updates

- Refresh translation files

## August 2026

### Improvements

- Add surface metadata type (#2081)
- Download apk directly when updating to bundle-incompatible version from settings
- Implement HTTP inference (#2071)
- Passive timers (#2025)

### Bug Fixes

- Fix github bug reports not being prefilled
- Fix missing final photo for auto capture timers

### Data Updates

- Add habitat metadata to INSECTA protocol (#2072)
- Bump protocol version of protocols/insecta.cigaleprotocol.yaml [ci skip]
- Fix link, logo & description for INSECTA is_renat
- Re-add site url for INSECTA Psi-Biom
- Regenerate example protocols
- Remove wrong site & logos for INSECTA projects

### Translation Updates

- Refresh translation files

## July 2026

### Improvements

- Add GPS support in captured images and location metadata inputs
- Add q/a and d as keybinds for switching images in fullscreen views
- Add reload button for parallelism setting (See #1524)
- Add w/z and s as keybinds for changing confirmation status
- Close sidepanel when usig import more images button (Closes #1947) (#1949)
- Custom formatting of numeric metadata (Closes #1941) (#2017)
- Don't forget neural inference confidence scores when manually changing metadata
- Dont overwrite confidence score if new one would be 1 (#1895)
- Dont show persistent storage warning toast on Safari either
- Fix Lightbox content not being horizontally centered
- Fix border radius for postion=top BottomDrawer
- Fix missing spacing around bottom drawer group titles
- Fix selection panel in metadata combobox being to tall when search results are few
- Hide keyboard hint from ButtonSecondary[tight] if its also shown in its tooltip
- Implement camera (active mode) to snap pictures directly!
- Implement capture inference
- Implement pinch to zoom and swipe to pan
- Improve errors related to execution or validation of Jsonata expressions
- Improve layout of mobile suggestions classifier
- Improve shoot button in capture mode with timers
- Infer confidence value of GPS-inferred metadata from GPS precision metrics (Closes #1467) (#1983)
- Line up 0:00'00" with actual end for capture timer status message of INSECTA
- Make boxes list in fullscreen cropper collapsible
- Make mobile cropper experience more immersive
- More EXIF fields from capture mode and RAW images
- Only show most useful units instead of everything in metadata inputs
- Open on session details page when session has no images (Closes #1742) (#1915)
- Proper APK download page (#1867)
- Remove click-on-empty-to-import (Closes #1840) (#1842)
- Show on toolbar when undo/redo are not possible
- Support touch screens for box creation & modification
- Swipe-to-dismiss toasts (Closes #1498)
- Timers in capture mode (#1986)
- Trim session name (Closes #1662) (#1913)
- Use JSONata instead of handlebars for non-string metadata types
- Use space word instead of the spacebar character in keyboard shortcuts (Closes #1876)
- Use total lap count - 1 instead of entire lap count in status message of capture timer for INSECTA

### Performance Improvements

- Implement index-based searching for metadata options

### Accessibility Improvements

- Disable layout transitions when prefers-reduced-motion
- Disable metadata combobox expand/reduce description animations when prefers-reduced-motion

### Bug Fixes

- Always enable results tab (Closes #1843)
- Fix (probably) overscroll behavior x stuck to none after going to cropper
- Fix ModalConfirm:show never resolving on mobile when tapping outside to close
- Fix background being black on desktop in cropper
- Fix boxes list wasnt scrollable
- Fix cannot go to next image when on cropper, and file count is wrong
- Fix close button doesnt work in narrowing classifier (Closes #1829)
- Fix cropper n-point creation tools
- Fix error on capture save on Android when cannot get current location
- Fix exif data processing
- Fix horizontal overflow on fullscreen cropper (Closes #1822)
- Fix kobotoolbox accounts with a non-bool extra_details.newsletter_subscription /notify
- Fix mobile metatadata combobox's description tab expanding/collapsing even when not the current tab
- Fix mobile tabbar not hidden on navbarAppearance=hidden pages
- Fix mousewheel-drag-to-pan wasnt working anymore
- Fix navigating to image without saved zoom state would not reset zoom
- Fix new default expression for session started_at metadata in INSECTA
- Fix update button on settings on mobile app
- Ignore EXIF orientation (Fixes #1824)
- Maybe fix longpress to select sometimes makes the entire app unresponsive to touches (Closes #1911)
- Polyfill Uint8Array.{from,to}Base64
- Polyfill newer Set methods (Closes #1794)
- Run classification inferences per-subject sequentially
- Try fixing longpress vs regular clicks on card media
- Use a different issue template for feature request button when submitting via github

### Data Updates

- Add camera settings -related metadata in INSECTA protocol
- Bump protocol version of protocols/insecta.cigaleprotocol.yaml [ci skip]
- Fix wilkella-argentata handling for IDmyBee
- Regenerate example protocols
- Regenerate protocols (only Xper3 step)
- Use new favicon logo

### Translation Updates

- Refresh translation files
- Translate via Weblate (English)
- Use Maj instead of Shift to display keyboard patterns

## June 2026

### Improvements

- Add explanation for quota in /storage
- Add export to xper3 button in narrow classifier
- Add icons to export options
- Add infer.neural.output.select to change selected values after inference
- Allow explicitly marking which metadata are to be used for classification
- Enable persistent storage, add storage manager
- Generic storage backend: image storage (Closes #1728)
- Handle empty session metadata forms
- Handle non-browser environments in localeFromNavigator()
- Ignore unknown metadata when cascading
- Improve warning styling for bottom drawer submenu items
- Serve live updates for the android application (Closes #1756)
- Shake to report bug (#1784)
- Use Xper3 logo for open candidate list export modal button
- Warn if low on storage quota

### Bug Fixes

- Add UTF8 BOM to CSV file in export
- Add missing mobile top bar on storage management page
- Fix Ctrl-A not working (Fixes #1825)
- Fix alignment of mobile topbar actions
- Fix classifier confirmation progress bar
- Fix cors proxy usage (#1707)
- Fix merge of enum metadata values with non-numeric option keys
- Fix sortable/groupable imported metadata not showing up
- Handle imported metadata in cascades
- Rework imagefile/image/observation deletion

### Data Updates

- Add IDmyBee protocol
- Add missing crop metadata for IDmyBee protocol
- Add weighted selection for morphogroup inference
- Bump protocol version of protocols/insecta.cigaleprotocol.yaml [ci skip]
- Change select expression for IDmyBee morphogroup inference
- Cleanup IDmyBee protocol & handle version bumping
- Collapse Andrena group in IDmyBee protocol
- Configure IDmyBee export filepaths
- Fix IDmyBee protocol
- Fix morphogroup cascades
- Fix some species from Google Drive folder were not added
- Regenerate IDmyBee protocol
- Regenerate example protocols
- Remove IDmyBee from built-in protocols
- Remove andrena metadata group from entomoscope & insecta protocols
- Remove incorrect namespace from metadata IDs in IDmyBee protocol

### Translation Updates

- Refresh translation files

## May 2026

### Improvements

- Add browser ^& device info on about page (Closes #1568)
- Add bug report button in fullscreen views
- Add lightbox to enum options' images
- Add loading screen while defaults are doing an initial resolve on session metadata form
- Add logo & summary fields to protocols (Closes #1621)
- Add notification on mobile app when export saved to open the file
- Add separate tab for chosen metadata in narrowing classifier
- Allow both neural & sidecar inference at the same time on a crop metadata
- Allow deselecting by clicking on selected option in narrowing classifier
- Allow grouping/sorting by morphogroup
- Allow neural inference on multiple metadata, use inferred metadata in classifying narrower (#1657)
- Allow protocols to force presentation of a enum metadata to combobox or buttons
- Allow scrolling through description of candidate species
- Allow selecting multiple options (stores them as alternatives), show narrowing power of every option in describe tab
- Bring back gap in preview sidepanel metadata list
- Catch not-found cases for observation & focused metadata in fullscreen classifier views
- Compute matching candidates such that they take multiple choices for a same metadata into account
- Create a rudimentary "latest APK" download page for nightly builds
- Create observations at image import time
- Defer toast emission until after navigation in toast+goto sequences (#1579)
- Disable next-step tabs until they are relevant (#1663)
- Explicitly ask for protocol when creating session (Closes #1580) (#1661)
- Fix missing gap between metadata inputs on session metadata forms
- Fix wrapping of boxes' action buttons on fullscreen cropper
- Guard against crashes if a non-finite value is passed to ProgressBar
- Handle RAW photos
- Handle empty search result in describe tab of narrowing classifier
- Hardcode backbone protocol as default for new sessions when available
- Hide export-to-folder button on mobile app
- Make taxonomy metadata group narrowable too
- Move all navigation & confirmation related actions to top bar for all fullscreen views
- Only hide native splash screen once loading bar starts
- Open in-app browser for KoboToolbox account registration on mobile
- Order by narrower weights first, then by narrowing power (#1619)
- Prevent "classification metadata not found" errors when changing session's protocol
- Preverse scroll between tab switches in narrowing classifier, and reset scroll when search results change
- Rework layout of fullscreen views to add a global top-bar
- Setup deeplinking
- Share a /protocols/import URL instead of a file in protocol list (#1558)
- Show directory picker to save file instead of sharing it on mobile app
- Show distance to choices for eliminated candidates
- Show list of remaining/eliminated candidates on the side in narrowing classifier
- Show protocol description above session metadata form in session details page
- Space out paragraphs in rendered markdown text
- Trigger a share instead of a download on export protocol button, on platforms where it's more appropriate
- Use a different app icon for nightly builds
- Use a different app name for different flavors

### Performance Improvements

- Don't recurse when cascading metadata (Closes #1571)

### Bug Fixes

- Delete empty observations when a bounding box is removed
- Fix assetlinks fingerprint for non-preview builds
- Fix back button behavior on Android
- Fix bugs with combobox's input text when closed
- Fix cannot infer location- or boudingbox-type metadata from sidecar files
- Fix cannot select YAML protocol file on mobile app (Closes #1560)
- Fix deeplinking by removing custom URL scheme handling
- Fix destination path computation for saving as file on mobile app
- Fix file downloads not working on mobile app
- Fix fonts falling back to Arial
- Fix incorrect URL for INSECTA source in builtin protocols list on main
- Fix initial focused box for fullscreen cropper with set observation
- Fix loading spinner hidden too soon when opening session
- Fix notifications not being sent on mobile app
- Fix notifications setting always showing state as Off
- Fix parallelism setting's input not showing on mobile
- Fix pdf-to-png-converter v4 filter condition (kind !== → kind ===)
- Fix photos stretched on observation/image cards
- Fix session metadata form being always empty
- Fix sidepanel horizontal scroll when filename too long
- Fix tab bar showing when in about page
- Fix value of website_host for preview builds of android app
- Make assetlinks static
- Setup WEB_ORIGIN to prevent bugs on mobile app
- Try fixing deeplinking by not adding non-preview assetlinks to PR preview domains and fixing fingerprint for preview domains

### Data Updates

- Add andrena group to Entomoscope protocol
- Add logos to INSECTA project type metadatas
- Add neural inference to crop on Entomoscope protocol
- Bump protocol version of protocols/entomoscope.cigaleprotocol.yaml [ci skip]
- Bump protocol version of protocols/insecta.cigaleprotocol.yaml [ci skip]
- Fix logo assets generation for mobile app
- Handle new location format, ai disabled case and no location case in Entomoscope sidecars
- Improve Xper3 data import into backbone protocol
- Regenerate example protocols
- Regenerate logo assets for local development builds
- Remove Xper3 placeholders from andrena metadata option descriptions
- Serve assetlinks
- Setup logo assets generation
- Update Entomoscope protocol
- Update logo assets
- Update thumbnail selector for Entomoscope protocol
- Use different colors for the badges in the mobile app icon

### Translation Updates

- Refresh translation files
- Regenerate translations
- Translate via Weblate (English)

## April 2026

### Improvements

- Add progress bar to startup screen
- Add trim helper to protocol templated strings
- Allow pulling remote sessions with metadata from KoboToolbox (#1373)
- Handle older kobocollect rows before column xpath change
- Redirect to / when trying to access /results without a current session
- Skip builtin protocol imports only based on the presence of a same-source local protocol
- Validate that protocol:remote.kobocollect.form URL is #/forms/...

### Performance Improvements

- Don't do app startup before / -> /sessions

### Bug Fixes

- Fix /results
- Fix jank when going back to sessions list
- Fix worker local storage type handling

### Data Updates

- Add Entomoscope to built-in protocols
- Add Entomoscope to protocols registry
- Add HQ to camera_model in entomoscope protocol
- Regenerate example protocols
- Setup kobocollect imports for Entomoscope protocol

### Translation Updates

- Refresh translation files

## March 2026

### Improvements

- Add indicators for requiredness of metadata
- Add metadata groups
- Add metadata images (#1310)
- Add session metadata form to results page
- Add warning modal when trying to export with metadata problems
- Allow importing whole metadata groups in protocols (#1371)
- Display images in compact enums
- Improve metadata inputs
- Put metadata images at the left side when possible
- Resolve defaults on session create, and don't set group/sort options if metadata don't support it

### Bug Fixes

- Dont assume json when checking for protocol updates (#1374)
- Fix description hidden by very long cascades in vertical fullscreen classifier
- Resolve defaults on results tab load
- Support YAML builtin protocols

### Data Updates

- Add INSECTA protocol
- Add metadata from Xper3 descriptors
- Adjust required, default and temperature range for INSECTA
- Fix INSECTA protocol
- Regenerate example protocols
- Set default for strictness metadata in default protocol

### Translation Updates

- Refresh translation files
- Update po files

## February 2026

### Improvements

- Add a protocol registry notion
- Add default values on metadata definitions for session metadata (Closes #1223)
- Add map for displaying/inputting location metadata values
- Enlarge ∞ character when no file size limit on file metadata input
- Implement export-to-folder
- Implement file metadata
- Implement metadata units & conversions
- Implement protocol metadata imports
- Implement range & pattern/regex constraints on metadata
- Implement sidecar metadata inference
- Improve clear button & confidence indicator on metadata inputs
- Improve error message in crop step of loadTensor()
- Improve numeric metadata inputs
- Include open session and metadata errors in bug report metadata, show metadata in modal
- Make carousel scroll buttons much more responsive
- Make classifier take observations instead of images
- Properly handle overflow of metadata labels
- Put full-screen-classifier open button disabled-help in tooltip
- Store inference errors in exports
- Support JSONC for protocol imports

### Bug Fixes

- Fix a test and fix $lib/file-tree
- Fix behavior of continue button in fullscreen classifier view
- Fix confirmation overlay not showing up
- Fix formatBytesSize()
- Fix fullscreen classifier layout switching
- Fix infinite "sorting..." state when importing invalid session zip
- Fix input type=range on Chrome
- Fix layout switch in classifier not working immediately
- Fix navbar not hiding when going to cropper from classifier
- Fix session not switching when opening via Manage button on session card
- Fix tooltips not showing on disabled buttons
- Fix warning when JPEG file has no EXIF date (#1193)
- Prevent negative coords when converting bounding box to topleft format
- Raise error in storeMetadataValue if no subjects found

### Data Updates

- Add ranges on relevant metadata on example protocol
- Regenerate example protocols
- Remove now-unused confirmed_crop on example protocol

### Translation Updates

- Refresh translation files

## January 2026

### Improvements

- Add ETA as tooltip on navbar logo when processing is ongoing (Closes #51) (#1027)
- Add ability to catch coercion errors in switchOnMetadataType()
- Add confirmation for classification full-screen view
- Add full-screen classification view
- Add icons to labels for classify fullscreen view's cascades, description and synonyms
- Add protocol auto-updating (Closes #954) (#1088)
- Allow changing tolerance settings for grouping in gallery tabs
- Allow grouping observation with hundreds number precision
- Cap height of synonyms list
- Don't cut the 0 in 0.n% in the classifier option bar buttons
- Fix opacity of disabled ButtonSecondary
- Fix vertical line in zip contents preview tree not extending when scrolling
- Handle empty state for tab settings group/sort metadata submenu
- Handle invalid grouping/sorting settings gracefully
- Implement average merge method for enum metadata
- Improve keyboard shortcuts hints
- Improve option bar prev/next button content alignemnt
- Make Chrome scrollbars thinner
- Make full-screen views' navigation order match their galleries' group & sort settings
- Make gallery groups collapsible
- Make model switching less buggy (#1110)
- Prevent weird layout shift when switching layout options
- Rajouter validation pour les forms de creation d'issue (Closes #1049)
- Safeguard against crashing if somehow a plural i18n message doesn't have enough candidates
- Safeguard against storing >1-confidence metadata values
- Save fullscreen classifier layout setting in session
- Show loading spinner when opening a session
- Show loading state on fullscreen classifier open sidepanel button
- Show uncompressed zip size estimate
- Sort metadata in tab's sort/group dropdowns
- Stabilize width of option bar in classifier
- Take crop padding into account when estimating .zip sizes (#1052)
- Turn results modal into a full page, complete with zip files preview and size estimations
- Use enter key glyph to display Enter in keybind hints
- Use skeleton UI instead of spinners where relevant (Closes #1047)
- Use submenus to shorten tab settings dropdown

### Bug Fixes

- Fix UI not reflecting confirmed status change on spacebar/continue button
- Fix aspect ratio issues in CroppedImg
- Fix click-to-import triggering when clicking on buttons in gallery groups' headers
- Fix crashes related to metadata merging code changes
- Fix current tab indicators not showing on non-root base path deployments
- Fix data about current option not shown when fullscreen classifier is the initial page load
- Fix duplicates in sort/group metadata submenus
- Fix inference models not being cached (Closes #1077)
- Fix location of PWA manifest
- Fix reactivity over value prop of MetadataInput
- Fix schema for MetadataRecord.confirmed
- Fix sessionId index name for file tables
- Include protocol ID in caching key when using string-form HTTPRequest for inference model
- Parse serialized date metadata values with fractional seconds
- Prevent details of the fullscreen classifier page not being there on first page load
- Prevent zip preview from being empty if we went from import tab to results tab directly
- Reset collapsed groups state when group settings change
- Restore group and sort settings when importing an exported session

### Data Updates

- Add missing images for builtin protocol
- Commit new images when regenerating protocols
- Correctly get all relevant images from Jessica Joachim for built-in protocol
- Fix builtin protocol's images from Jessica Joachim
- Regenerate builtin protocol
- Regenerate example protocols
- Set groupable and sortable on relevant metadata for built-in protocol

### Translation Updates

- Refresh translation files
- Translate via Weblate (English)

## October 2025

### Improvements

- Add beta disclaimers
- Add default crop padding setting
- Add field label for protocol description
- Allow deleting option from option details page
- Change icon pack to Remix Icon (#776)
- Clarify that pattern repeats by adding labels to faded nodes in diagram
- Color differences-with-remote-protocol count according to amount of changes
- Document variables in export configuration
- Don't update DB if error occured in updater
- Enlarge panels when sidebar is collapsed
- Finish authors editing
- Finish crop settings
- Finish protocol diffing
- Fix alignment on RowProtocol
- Fix font family in keyboard hints
- Fix math font
- Fix width of buttons in protocol selection page
- Implement diffing of protocol with its remote, upstream version
- Improve appearance of changes with remote protocol
- Improve other model setting inputs
- Improve style of arrays in protocol changes-with-remote list
- Make debug dumps smaller in preview panel
- Make parallelism configurable (Closes #700) (#767)
- Make version input monospace
- Migrate from hash-router-based URLs
- Prevent image numbers in cropper navigation from becoming small
- Put number of cards in grouped grid headings in monospace font
- Put search bar above new option field in options edition page
- Remove Manage protocols button on settings flyout
- Remove checkmark icon from continue button in cropper
- Show loading spinner on card while loading cropper view
- Show options count on metadata navbar
- Switch monospace font to Martian Mono
- Tweak text styles in /about
- Validate bundle analyzer modes on config load instead of assuming type

### Bug Fixes

- Fix computation progress for protocol diffing not showing up
- Fix displaying of added metadata in protocol diffing
- Fix fonts not loading
- Fix option description updates not store in db
- Fix some bugs
- Fix translations not working anymore
- Remove weird import in sidepanel's +layout.svelte

### Data Updates

- Regenerate example protocols

### Translation Updates

- Fix some weird msgids
- Refresh translation files
- Reset translation file changes
- Translate font credit line for Martian Mono in about page
- Translate some more
- Translate via Weblate (English)

## December 2025

### Improvements

- Add deletion confirmation modal for session deletes
- Add issue submit modal
- Add keyboard shortcuts for issue submitting
- Add radio buttons presentation for smaller enum metadata
- Add undo/redo buttons to UI
- Allow editing metadata option synonyms in protocol editor
- Allow multiple images on a single metadata option
- Allow specifying metadata option ordering for enums
- Allow unrolling stacked cards (e.g. observations with >1 images)
- Allow using a date metadata to set file mtime in zip export
- Cancel all tasks when switching sessions
- Clear undo stack when switching sessions
- Display enums with compact representation when they have ≤10 items
- Fix card overlays going over grouping header
- Handle viewing sessions with unavailable protocols
- Hide navbar in cropper (#921)
- Implement MetadataEnumVariant.{color,icon} (#956)
- Implement session protocol change
- Improve cascades display in combobox
- Improve disabled state (and transitions from/to disable state) for Button{Secondary,Primary}
- Improve lightmode error background color a bit
- Improve remote protocol import flow
- Indicate scrollablility on MetadataCombobox description part (Closes #995)
- Introduce session-level metadata in protocol definition
- Left-align cards in AreaObservation (Closes #950)
- Make analysis.json's zip filepath non-customizable
- Make inference model selections per-session
- Make session description editable
- Mention sessions using the protocol when deleting it
- Remove unsaved work indicator in protocols list
- Round corners of unrolled group background
- Show app version in about page
- Show icon & color of cascaded values in combobox
- Show notification when app update is found or was installed
- Show synonyms when metadata search matched by synonym
- Use title attribute when putting a tooltip on a element inside of a <dialog>

### Accessibility Improvements

- Allow ButtonInk to be a <a> tag, expose this for toast actions

### Bug Fixes

- (probably) fix splitting observations
- Don't apply undos if operation was for a different ImageFile
- Don't push operation to undo stack if its data is invalid
- Don't put protocol id as default description for new sessions
- Fix EXIF extraction not updating UI with metadata values
- Fix OK button showing up on all toasts (Fixes #992)
- Fix cannot import results zip into session if export has session metadata values set
- Fix deleteSession
- Fix image deletion not working in import tab
- Fix metadata change DB writes not being reactive
- Fix observation merging making observations disappear
- Fix observation merging sometimes not working on Chrome
- Fix observation splitting not working
- Fix undo stack depth limit enforcement
- Make metadata option description actually optional
- Make metadata value clear button work on import tab and on session metadata
- Make sure preview image of >1-images-observation is the first image of the selection used to group it up
- Put tooltips above bits-ui flyouts (e.g. comboboxes)
- Retrieve session description for zip export when importing it, fallback name when saved one is empty
- Set manuallyModified when changing session metadata values
- Show description of options on MetadataInput when presenting as radio buttons
- Sort metadata options by index instead of (non-specified) ordering property
- Try fixing full-page reload on each goto() navigation in prod only

### Data Updates

- Add ETA and exponential retry wait time for IUCN augmentation script
- Add icon-padded.png logo
- Difficulté d'ID et statut IUCN dans le proto. d'example (Closes #369)
- Fix extra ff in color hex of conservation_status metadata option
- Forward-port session metadata in example protocol
- Get IUCN conservation status from the IUCN Red List API
- Handle more IUCN codes
- Prevent JJ script from deleting other cascades when augmenting
- Regenerate example protocols
- Try fixing ordering of conservation_status and identification_difficulty
- Use JJ site for genus descriptions too (#920)
- Use images instead of image when generating example protocol

### Translation Updates

- Refresh translation files
- Translate via Weblate (English)
- Update translations

## November 2025

### Improvements

- Add _obsN in exported images' file names
- Add notifications (#775)
- Add {{numberInObservation}} in export filepath templates
- Add {{observation.number}} and {{numberInObservation}} to export path templates (#904)
- Add {{observation.number}} in protocol export path templates
- Adjust colors
- Disable auto-classification of uncropped images (#888)
- Introduce metadata option synonyms
- Select Arthropods model by default on built-in protocol (#906)

### Bug Fixes

- Corner handles of crop box were transparent when hovered or held
- Fix 404 when going to /
- Fix full-page reload for goto()s
- Fix learn more URL in default protocol
- Fix models not changing or glitching when switching models while on the tab (#905)
- Fix mystery null values in synonyms for built-in protocol
- Fix whole-page reload on every <a> click

### Data Updates

- Regenerate example protocols
- Rewrite Jessica Joachim script (#824)
- Search with synonyms in Jessica Joachim site when generating built-in protocol
- Set synonyms on species for built-in protocol

### Translation Updates

- Refresh translation files

## September 2025

### Improvements

- Add prepare for offline use feature
- Add retry button on cards in classify & crop tabs
- Add selection and sidepanel to crop tab
- Allow reverting crops even when no initial boxes exist
- Allow selecting loading cards, cancel tasks when hitting Delete on selection
- Compute alternatives and confidence scores of cascaded metadata values (#693)
- Don't apply bounding boxes to cards on import tab
- Ensure protocols don't have duplicate metadata IDs before saving to database
- Error on too-large images in the import tab
- Error out when upgrading a protocol but the newly downloaded one doesn't declare a version
- Fix ID validation
- Fix alignment of search icon and search bar on protocol tab
- Go to import tab when clicking on already-selected protocol on /
- Group observations/photos by whether they have bounding boxes (#688)
- Improve no images state when on crop or classify tabs
- Improve option/metadata not found states
- Improve protocol management page
- Make classmapping download represent only 10% of progress bar for model loading
- Make confidence of bounding boxes aligned with dimensions
- Make default observation label customizable (#606)
- Make grid size customizable
- Move detection analysis to crop tab
- Prevent weird jittering of progress bar when using multiple sw&rpc nodes
- Prompt for more files to import on empty gallery clicks on import tab
- Put model selection in navbar tabs
- Remove grid lines background in cropper view
- Show first digit after comma on confidence percentage when value is less than 1%
- Show parallelism numbers in /about
- Stay on same tab inside metadata panel when switching metadatas
- Style the range input
- Use color on a gradient scale for confidence percentages

### Performance Improvements

- Improve general performance
- Parallelize job queue

### Accessibility Improvements

- Remove useless default aria-label for switch buttons
- Set aria-label on icon-only buttons

### Bug Fixes

- Don't preconnect to google fonts domain, fix font loading on preview builds
- Fix all monospace text is in italics
- Fix bug when cascading non-namespaced cascades
- Fix cards unselectable after ungrouping
- Fix checkboxe's checkmark would escape from scrolling
- Fix current protocol was lost on page reload
- Fix error toasts were not red anymore
- Fix file picker triggered by clicking on import tab
- Fix fonts not loading
- Fix href(...)
- Fix loading state never disappearing on crop tab cards
- Fix progress bar would stop before 100%
- Fix retry button in classify tab
- Fix retry button on crop tab cards
- Fix small-confidence alternative metadata values would prevent classification from succeeding
- Prevent caching attempts on non-HTTP schemes
- Prevent keyboard shortcuts from triggering when typing text into a field

### Data Updates

- Add beamup.origin to generated arthropods protocol
- Regenerate arthropods protocol (#689)

### Translation Updates

- Localize metadataPrettyValue
- Translate date- and number-related formatting

## August 2025

### Improvements

- Add a separate pool for toasts originating in modals
- Add keyboard shortcuts for navbar
- Add progress percentage in browser tab title
- Display proper .cr2 import error toast on linux
- Don't abort results zip generation if EXIF write fails
- Group keyboard shortcuts in help modal
- Handle too-large image errors gracefully
- Improve appearance of small delete buttons
- Model preselect URL params: Use 0 instead of -1, and 1-based indices
- Prevent going to classification tab while detection analysis is ongoing
- Raise memory limit for JPEG image decoding
- Remove "model loaded" toast

### Accessibility Improvements

- Improve accessiblity of RadioButtons and protocol selection UI

### Bug Fixes

- Correctly await transaction end in openTransaction
- Fix cannot set classification & crop models at the same time via URL parameters
- Fix results import
- Fix some jankyness in error displaying when deleting ImageFiles
- Prevent empty observations from being created when deleting an image in the import tab
- Surface errors in toast when ImageFile could not be created

### Data Updates

- Regenerate arthropods protocol

### Translation Updates

- Translate inference unavailable tooltips

## July 2025

### Improvements

- Add initial loading screen
- Add links to README in other languages
- Add messages to make initial load screen more interesting
- Allow deleting images from cropper view (Closes #389)
- Disable crop padding UI when export doesnt include cropped images
- Don't close import URL-preselected protocol modal until import finishes
- Don't throw inside a catch handler
- Hide "no inference" indicator icons in navbar when no protocol is selected
- Hide native titlebar
- Improve default native window dimensions
- Improve title bar integration for native app
- Introduce relative crop paddings (#466)
- Make protocol import button's icon consistent with the upload more photos one
- Make whole native window draggable during initial load
- Persist selected protocol models
- Prevent deleting active protocol
- Run bounding box inference on service worker
- Set minimum window size for native app
- Set native progress bar for electron app
- Show Electron versions in /about
- Show OS info in /about for Electron builds
- Show cascades on metadata enum combobox (Closes #373)
- Show feedback when protocol upgrade is in progress
- Show translation completion on languages switch

### Performance Improvements

- Cache npm i and playwright browsers

### Bug Fixes

- Cancel box creation when dragging outside crop surface
- Correctly unserialize value when updating state from storeMetadataValue
- Don't opt out tfjs from vite dep optimization
- Dont hardcode database name & rev no. in neural worker
- Fix (and test) JSON schema generation
- Fix CSV export not containing valueLabels
- Fix boxes in cropper not updating until mouse is released
- Fix cache handling for models
- Fix cannot go to classify tab when classification inference unavailable
- Fix cropping for imload
- Fix devtools not opening on electron builds
- Fix dialog closing if click on background (but not backdrop)
- Fix errors when running classification on images without crops
- Fix export crop padding only extending in topleft direction (#465)
- Fix import tab when neural inference unavailable
- Fix light example protocole generation
- Fix logic for deciding to show OS architecture in /about
- Fix numeric and string metadata type updates
- Fix offset is not uint error when classifying image without cropbox
- Fix os info in /about on native app
- Fix os information for native app in /about
- Fix package versions in /about not updating
- Fix sw not activating on production
- Fix upgradeProtocol()
- Fix white page in Electron prod build
- Go to next image after deleting in cropper view
- Limit minimum width on sidepanel (Fixes #441)
- Only run languagesCompletions() within browser
- Open database before writing protocol in importProtocol
- Prevent ghost boxes in cropper view when navigating quickly
- Protocol tab not highlighted after importing model from preselection URL
- Refresh relevant tables after upgrading protocol
- Support ImageFile subject IDs in storeMetadataValue
- Update merged metadata values passed to sidepanel on metadata changes
- Use a dedicated Worker instead of the SW for off-thread computation

### Data Updates

- Add icons for Electron app
- Fix large classification model name
- Fix wait-for-analysis logic
- Regenerate arthropods protocol
- Use real protocol in screenshots

### Translation Updates

- Add ja locale
- Extract "Confiance: x%" in ConfidencePercentage
- Extract translatables (#477)
- Translate Confirmed popup on cropper view
- Translate initial loading text
- Translate new strings to English
- Translate readme

### Legal Changes

- Add emojis at bottom of readmeeee <3
- License under MIT

## June 2025

### Improvements

- Add a loading progress bar for models
- Add learn more URLs to generated protocol (GBIF)
- Add visual indicator when protocol does not define detection/classification inference
- Allow adding padding to the crop box when exporting (Closes #135)
- Allow disabling inference on a protocol that has it defined
- Allow multiple models for neural inference (Closes #334)
- Allow preselecting a remote protocol
- Allow preselecting model in URL (closes #337)
- Load options in metadata inputs panel
- Prevent loading model multiple times
- Put import protocol button in loading state while protocol is importing
- Reintroduce classmapping in protocol spec for neural inference of enum metadata
- Replace taxonomic metadata with just cascades in metadata enum variants
- Sort options by label after loading on sidepanel
- Support full HTTPRequest instead of just URLs for protocol models

### Bug Fixes

- Fix 17k model URL in example protocol
- Fix ?protocol not cleared after selecting another in /
- Fix EXIF data processing
- Fix alternatives not showing labels in metadata panel
- Fix cannot delete observations
- Fix loading options in sidepanel when multiple protocols are loaded
- Fix protocol update not preserving existing species' keys
- Fix scripts/add-species-from-google-slides
- Handle inferenceless protocols
- Limit add-species-from-jessica-joachim to lightweight model's classes
- Protocol generation: sort options with numerical keys correctly

### Data Updates

- Also include lightweight-protocol-only species
- Regenerate arthropods protocol
- Sort options by label in example protocol

## May 2025

### Improvements

- Rework "crop confirmation" representation, add global revert button
- Add "import more" button in sidepanel
- Add 'union' metadata merging strategy, for bounding boxes
- Add a background blur for cardobservation with cropped images
- Add empty state for keyboard shortcuts help modal
- Add hand tool
- Add keybinds for zoom =0, ++, --
- Add keyboard shortcut to highlight prev/next box
- Add loading spinner for cropper view image
- Apply crop to sidepanel images
- Auto-select boxes when creating/changing/deleting
- Don't include technical metadata in CSV export (Closes #228)
- Finish script!
- Fix next-unconfirmed cycling
- Fix version check button in protocol selector way too wide
- Implement results zip import
- Improve keyboard hints a bit
- Introduce protocol versioning
- Make compact ButtonUpdateProtocol more compact
- Move global revert / confirm buttons to top
- Only cachebust protocol images when they actually change
- Only show "how to create a box" tip when it's relevant
- Preserve zoom states for every image
- Prevent confirmed crop indicators flicker when adding new box
- Properly recover lost whitespace from ODP text:s elements
- Refactor protocol generation process, include more GBIF data in it
- Scroll to highlighted box in list
- Show final dimensions on crop boxes in list
- Support markdown in metadata option descriptions (Closes #115)
- Surface metadata merging errors
- Use markdown in description

### Bug Fixes

- Fix various zip export errors, use jsdoc @import in some places
- Add missing manuallyModified prop in results json schema
- Also delete references to image in observations when deleting image
- Cachebust protocol update checks and upgrades
- Fix Digit* keybinds not triggering with shift-row
- Fix blurfill on CardObservation being short
- Fix bounding boxes on CardObservation misaligned
- Fix cannot create new boxes
- Fix cannot mark as confirmed when no bounding boxes
- Fix cannot mark as confirmed when no bounding boxes on image
- Fix i18n
- Fix invalid URL for arthropods protocol species URLs from Google Slides
- Fix metadata combobox displayed under selected card (Fixes #234)
- Fix missing dimensions property when creating new Image of new bounding box
- Fix renovate config
- Fix stretched bounding box thumbnails
- Fix version incrementation for example protocol generation
- Handle cropConfirmation-less protocols
- Hide autoscroll indicator on Firefox
- Mark whole ImageFile as confirmed when creating a new box
- Maybe fix ghost box from pervious image when autoskipping
- Prevent moving/resizing boxes with mousewheel click or while panning
- Remove $ark.object table keys from generate json schemas
- Restore observation IDs when importing a results zip file
- Show sidepanel even when there are only files that aren't imported yet
- Try fixing sequence numbers still not stable-ordered by changing ordering key
- Use max instead of average for enum metadata in example protocol

### Data Updates

- Add cache busters to image URLs of example protocol
- Download GBIF-sourced protocol images
- Example protocol: make clade parents generation object order-stable
- Fix cachebust for generated protocol, save image diffs
- Fix cachebuster logic for protocol generation
- Fix cachebuster logic for protocol generation (for good this time)
- Fix scripts/utils:photoChanged
- Forward-port confirmationCrop for default protocol definition
- Generate taxonomy.json using species list from protocol instead of classmapping
- Improve GBIF photos & descriptions choice a bit
- Make keys of new species from Google Slides stable
- Name example protocol appropriately
- Protocol generation: also use CC-BY-NC GBIF photos, credit even when no reference page
- Regenerate arthropods protocol
- Rename example protocol
- Use real Google Drive folder url

## April 2025

### Improvements

- Get rid of builtin protocol, preload arthropods transect
- Add MetadataValue.manuallyModified, shown in export analysis json too
- Add a keyboard shortcut for autoskip mode toggle
- Add bouding box!!
- Add button to revert to infered crop, add clickable unconfirmed crop empty seal
- Add custom corner cursors for 4point-mode (Closes #203)
- Add focus button
- Add hint to create new box
- Add keyboard hints for per-box actions, add revert to initial keyboard
- Allow creating crop box in any drag direction with select&drag (Closes #204)
- Allow dragging sides of the crop box
- Back button and basic keybinds
- Bounding box creation & auto-skip
- CSS-based cropping works!!!!
- Cram more cards per line, justify with space-around (Closes #191)
- Don't preemptively open cropper to first image when going from import tab
- Finish revert button, add (un)confirm toggle
- Highlight and scroll to element we were on when going back to crop gallery view
- Implement 2/4-point crop and move tool
- Improve appearance of global confirmed status icon
- Improve spacing for auto toggle
- Make --bg2 nicer in dark mode
- Make 4point mode work in any order
- Make confirming a crop more explicit
- Make cropping progress clearer
- Make protocol cards a bit narrower
- Mention that cigale autosaves stuff
- Put keyboard shortcut hints in tooltips
- Redesign protocol cards in /protocols
- Restore current protocol from local storage explicitly
- Retain crop page state (which image we're cropping) and select first image when going to tab for the first time
- Rework cropper navigation, add continue button
- Set tab title
- Set tab title for crop/[image], make them properly reactive
- Show when a image has a confirmed crop, improve icons
- Use --bg2 on CardObservation (Closes #140)
- Use app colors for links (Closes #197)
- Use app colors for tooltips
- Use monospace font for library versions
- make backdrop stand out more in dark mode (Closes #141)

### Bug Fixes

- Change builtin protocol ID to force redownload
- Fix RangeError: too many arguments when exporting to zip with large images
- Fix cannot import images without a EXIF date
- Fix change area not updating on resize anymore
- Fix deletion of classification metadata when crop changes
- Fix import tab
- Fix interpolation of point index in debug display
- Fix leftover bounding box when switching to new image
- Fix missing pixels for precise bounding box display
- Fix revertToInferedCrop()
- Force light-theme colors for drag handles
- Prevent creating bounding boxes outside the image
- Prevent triggering keyboard shortcuts when a modal is open
- Recompute change area dimensions when image source changes
- Refresh cropper image rect on image load event (Fixes #206, fixes #205)
- Remove debug saveAsFile feur.jpeg
- Round percentages for crop
- Storred infered EXIF metadata values when _not_ NaN (Fixes #194)
- Temporarily disable image duplication when multiple crop boxes exist

### Data Updates

- Add a .v2 version of the protocol
- Fix favicon
- Pull .v2 protocol
- Regenerate arthropods protocol

## March 2025

### Improvements

- Allow ey and ex output tokens for detection model
- AAAAAAAAAAAAAAAAAAAAAAAA
- Add about page (not linked anywhere for now lol)
- Add feedback for loading/error states when exporting results
- Add proper model loading/error states, touch up global layout and navbar
- Add top-level crash handling and reorganize pages
- Add util functions to convert to AreaObservation's props object
- Add value labels for enum metadata in results analysis.json
- Add wikipedia links for options of species metadata
- Add yaml potocol deinition import
- Afficher l'aide des raccourcis dans la molette (closes #61)
- Allow AreaObservations to pass down bounding boxes
- Allow all 2-subsets of cx/sx/ex/w and cy/sy/ey/h atoms
- Allow deleting selection via Delete key
- Allow downloading a protocol definition template
- Allow importing multiple protocols at once
- Allow page to let toAreaObservationProps know what is a loaded image
- Allow protocols to define results.zip structure
- Allow quick import+select of protocol from /
- Allow resizing sidepanel (closes #53)
- Allow showing bounding boxes on CardObservation
- Also export a .csv file
- Analyze on import
- Ask for the protocol to use before doing anything else (Closes #75)
- Bounding Boxes
- C'est le début de la barre de navigation
- Choisir si on veut les images ou pas dans le téléchargement (closes #68)
- Define a real Transect protocol
- Disable merge button when less than 2 images are selected
- Display unrepresentable metadata values better
- Don't show bare images' cards when they are part of an observation
- Don't show preview sidepanel on crop page
- Ensure current tab is always valid for the current state
- Explicit loading screen for model loading
- Finish dark theme
- Fix & improve side panel, always show all metadata of the protocol
- Global progress bar, selection state sync & restoration
- Handle error states on images/observations
- Implement EXIF metadata extraction and bulk value writing
- Implement confidence and probability merging
- Implement observation merging/splitting and bulk image deletion
- Improve UI in some places, add "technical metadata" toggle, make crop a technical metadata, fix shortcuts
- Improve default observation label, allow changing observation label, show selection count/filename/label in sidepanel
- Improve empty states for import page and sidepanel
- Improve error messages on protocol imports
- Improve key order of exported protocol files
- Include confidence scores in CSV output
- Include valueLabel in images in analysis.json
- Infer taxonomic lineage recursively
- Intersperse observations and images, using their images' biggest id to sort
- Link side panel to state & db, centralize keyboard shorcuts, fix layout
- Make crop box more visible
- Make it work uwu
- Make navbar more centered
- Make usage of builtin metadata in protocol definitions clear
- Merge observations, download results zip file
- Persist current protocol ID
- Petit makup side pannel
- Reanalyze metadata.species if metadata.crop changes (closes #71)
- Redesign sidepanel
- Réglages
- Save uploaded images to database
- Select newly created observation after merge
- Selected newly created observation/images when grouping / ungrouping (closes #64)
- Set species' taxonomic lineage on species metadata value change
- Show cropped images on cards in classify step
- Show model source when loading or errored
- Show placeholder image when previewURL does not exist yet (closes #54)
- Split images after inferring crops
- Store bounding boxes in YOLO format
- Trois fois rien
- Turn all lone images into observations when arriving at classify page
- Use a map of id: metata in protocol exports instead of a list
- Use transaction for ctrl-u
- le preview pannel la o

### Performance Improvements

- Rendre le site installable et dispo offline (#92)

### Accessibility Improvements

- Add tooltip to settings nav button
- Ensure all ButtonIcon have a tooltip
- Make crop box & handles more visible in Cropup

### Bug Fixes

- Fix empty or out of date combobox
- Fix scrollbars lookin horrible on Chrome, and various other small things
- Add missing clade class in taxonomy
- Correctly namespace protocol metadata defs on import
- Define isLoading in crop page
- Don't include learnMore: null in generated protocol
- Don't trigger custom handling for Ctrl+A when inside an input
- Fix 0-key species displayed as (Unknown) in exported folder
- Fix asset URLs for model files in service worker
- Fix bounding box not showing on observation cards
- Fix csv export not showing enum labels for number-like enum keys
- Fix db state initialization
- Fix deletion not worky
- Fix deployment details modal not showing anything next to user picture if they have no displayname
- Fix disabled states for navigation tabs
- Fix excessive toRelativeCoords translation when storing inferred crop box
- Fix extracted exif date is incredibly wrong (closes #49)
- Fix ghost items left in selection after lone images fix when exporting
- Fix keyboard handlers executing more than once
- Fix logo size broked in Chrome
- Fix metadata display in sidepanel for observations
- Fix metadata merging logic
- Fix metadata values sometimes deserialized as dates because ISO 8601 is fucking insane
- Fix modal not centered, and could be closed by clicking on empty content inside
- Fix model input dimensions were switched around for jessica joachim
- Fix nav links
- Fix nav links not working on preview deployments
- Fix problems when opening new versions of the site since db schema changed
- Fix progress bar set total early when dropping new files (closes #50)
- Fix redirect to protocol choice page
- Fix some bugs, make date input work
- Fix split observation keybind (closes #62)
- Fix sw not actually using cache-models when matching a model request
- Fix taxonomy.json path on non-root-base deployments
- Fix various cute bugs
- Fix weird glitches when cards change
- Fix weird state desync on selection
- Fix weird things when merging observations
- Fix wide-docs combobox style
- Fix wrong bounding box when editing it
- Fix wrong details for related issue in DeploymentDetails
- Huuuuuuuuuuuuuuh fix some stuff ig
- Include images' metadata in analysis.json (closes #66)
- Loading spinner is way bigger than button icon when downloading results (closes #52)
- Maybe fix max/min strategy merging
- Only serve model files from cache when online
- Prevent badly shrinking images in combobox
- Prevent error when exporting results if an observation has less metadata than another
- Run classification on correct bounding box coords
- Shown crop box did not always match chosen thumbnail for stacked cards (closes #63)
- Turn lone images into 1-image observations before exporting

### Data Updates

- Add model declarations
- Bdd + reglages Ok mais pas modification
- Define species metadata enum using classpath
- Download models from media.gwen.works for now, because Git LFS and Gitlab suck ass
- Host model files on github instead
- Maintenant c'est plus jol
- No lfs, come back plz </3
- Regenerate arthropods protocol
- Reglages ok ?
- Use CNRS drive URLs for hosting model files

## February 2025

### Improvements

- AAAAAAAAAAAAa
- Add ButtonFloating
- Add TextArea
- Add feur
- Add keyboard shortcuts help popup when pressing "?" [REQUIRES GWENN/POPUP]
- Add toasts system (closes #23)
- Add toasts.success
- Add util functions for manipulating metadata, add more to database utils
- Adding onOff switch
- Bouton secondaire
- Create root layout
- Creation de la feature #14
- Define exportProtocol and importProtocol
- Export protocol files JSON schema!
- Finish toasts!!!
- Implement CardObservation
- Implement Modal (Closes #11)
- Implement ModalConfirm
- Implement file uploading
- Implement modal
- Implement multiselect through drag or keyboard shorcuts
- Implement shift-click selection!!
- Import tensorflow PoC from @tianoc
- InkButton
- Loading states, checkmark animation, clickable stacksize count, attrs forwarding
- Make hover state even prettier ^w^
- Make stacksize count bubble more subtle
- Only show title tooltip when title is ellipsed
- Prevent selecting text while dragging-select images
- RadioButton + Syling
- Re-add cursor: pointer to card
- Réglages
- Setup database!!
- Setup tooltips (closes #24)
- Tentative de dark mode
- Una metabannanna
- Use parent element of component for selection zone
- Use real colors for TextArea

### Accessibility Improvements

- Support prefers-reduced-motion

### Bug Fixes

- Balise Div qui manquait
- Fix /_components and preview deployments
- Fix _components not updating URL properly after setting props
- Fix descending shift-click selections
- Fix overflow of toasts on long messages
- Fix title jump when single-image observation gets selected/unselected
- Fix title unecessarily ellipsed when single-image
- J'espère que ça marche
- J'y crois encore
- Je croise les doigts
- Je pleure mais on croise les doigts
- Let DragSelect handle selection-by-click
- On a rien vu
- Prevent drag-selection from working outside of images container
- Prevent hover/focus styles for loading-state cards
- Ça se déploie pas

### Data Updates

- Add --bg-primary-translucent
- Add database typedefs and diagram
- Button bind:group add
- Button but better
- Cette fois c'est VRAIMENT la bonne pour reglages
- Changement imports
- Cécentrépaskegwennaditquifoksassoicentré
- Diversify example image sources
- Début de liste sympa pas fini mais cool
- Import fonts
- J'ai enlevé l'ombre
- Oui
- Radio Changes
- Radio button + Global CSS Color
- Radio button but better
- Réglages 2.0
