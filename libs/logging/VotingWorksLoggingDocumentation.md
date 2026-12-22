
# VotingWorks Log Documentation
## Event Types
Types are logged with each log line to categorize the log.
### user-action
**Description:** A log that results from a user taking an action, i.e. an election admin uploading an election definition to a machine.
### system-action
**Description:** A log that results from the system taking some action, i.e. the machine booting.
### system-status
**Description:** A log that results from the system updating on the status of a process it is running, i.e. completion of machine shutdown or boot.
### application-status
**Description:** Status update or message that the application took without user action.
### application-action
**Description:** Action taken by the votingworks application automatically when a certain condition is met. Example: When a new USB drive is detected, the application will automatically mount it.
## Event IDs
IDs are logged with each log to identify the log being written.
### election-configured
**Type:** [user-action](#user-action)
**Description:** The user has configured the machine with a new election definition (or failed to do so). Success or failure indicated by disposition.
**Machines:** All
### election-unconfigured
**Type:** [user-action](#user-action)
**Description:** The user has unconfigured the machine, removing the current election definition and all other data (or failed to do so). Success or failure indicated by disposition.
**Machines:** All
### auth-pin-entry
**Type:** [user-action](#user-action)
**Description:** A user entered a PIN to log in.
**Machines:** All
### auth-pin-entry-lockout
**Type:** [user-action](#user-action)
**Description:** A user entered an incorrect PIN to log in, locking out their account until the indicated time.
**Machines:** All
### auth-login
**Type:** [user-action](#user-action)
**Description:** A user logged in (or failed to log in). An optional reason key may be provided for failures.
**Machines:** All
### auth-voter-session-updated
**Type:** [user-action](#user-action)
**Description:** Session parameters for a logged in voter were updated.
**Machines:** All
### auth-logout
**Type:** [user-action](#user-action)
**Description:** A user logged out (or failed to log out).
**Machines:** All
### usb-drive-eject-init
**Type:** [user-action](#user-action)
**Description:** A request to eject the current USB drive was made by the user, the USB drive will now be ejected.
**Machines:** All
### usb-drive-eject-complete
**Type:** [application-status](#application-status)
**Description:** Attempt to eject USB drive complete. Success or failure indicated by disposition.
**Machines:** All
### usb-drive-mount-init
**Type:** [application-action](#application-action)
**Description:** The USB drive is attempting to mount. This action is taken automatically by the application when a new USB drive is detected.
**Machines:** All
### usb-drive-mount-complete
**Type:** [application-status](#application-status)
**Description:** Attempt to mount USB drive mount complete. Success or failure indicated by disposition.
**Machines:** All
### usb-drive-format-init
**Type:** [user-action](#user-action)
**Description:** A request to format the current USB drive was made by the user. The usb drive will now be reformatted for compatibility with VotingWorks software.
**Machines:** All
### usb-drive-format-complete
**Type:** [application-status](#application-status)
**Description:** Attempt to reformat USB drive complete. Success or failure indicated by disposition.
**Machines:** All
### application-startup
**Type:** [application-status](#application-status)
**Description:** Application finished starting up, success or failure indicated by disposition.
**Machines:** All
### printer-config-added
**Type:** [application-status](#application-status)
**Description:** Application saw a printer configuration added to the system, current connection status of that printer is logged.
**Machines:** All
### printer-config-removed
**Type:** [application-status](#application-status)
**Description:** Application saw a printer configuration removed from the system.
**Machines:** All
### printer-status-changed
**Type:** [application-status](#application-status)
**Description:** Application saw a change in the status of the currently connected printer.
**Machines:** vx-scan
### printer-print-request
**Type:** [user-action](#user-action)
**Description:** A print request was triggered.
**Machines:** All
### printer-print-complete
**Type:** [user-action](#user-action)
**Description:** A print request was completed. Success or failure is indicated by disposition.
**Machines:** All
### printer-clear-queue-request
**Type:** [user-action](#user-action)
**Description:** A request to clear the print queue was completed. Success or failure is indicated by disposition.
**Machines:** All
### ballot-print-request
**Type:** [user-action](#user-action)
**Description:** A ballot print request was triggered.
**Machines:** All
### ballot-print-complete
**Type:** [user-action](#user-action)
**Description:** A ballot print request was completed. Success or failure is indicated by disposition.
**Machines:** All
### device-attached
**Type:** [application-status](#application-status)
**Description:** Application saw a device attached to the system.
**Machines:** All
### device-unattached
**Type:** [application-status](#application-status)
**Description:** Application saw a device unattached from the system.
**Machines:** All
### workspace-config
**Type:** [application-status](#application-status)
**Description:** Message from the backend service about how it is configured while starting up.
**Machines:** All
### toggle-test-mode-init
**Type:** [user-action](#user-action)
**Description:** User has initiated toggling between test mode and live mode in the current application.
**Machines:** vx-central-scan, vx-mark, vx-mark-scan, vx-scan
### toggled-test-mode
**Type:** [user-action](#user-action)
**Description:** User has finished toggling between live mode and test mode in the given application. Success or failure is indicated by the disposition.
**Machines:** vx-central-scan, vx-mark, vx-mark-scan, vx-scan
### file-saved
**Type:** [user-action](#user-action)
**Description:** File is saved to a USB drive. Success or failure indicated by disposition. Type of file specified with "fileType" key. For success logs the saved filename specified with "filename" key.
**Machines:** All
### convert-log-cdf-complete
**Type:** [user-action](#user-action)
**Description:** The user has converted the log file to a CDF format for saving. Success or failure indicated by disposition.
**Machines:** All
### convert-log-cdf-log-line-error
**Type:** [user-action](#user-action)
**Description:** Error seen when converting a single log to the CDF format. This log line will be skipped. Disposition of this log is always failure.
**Machines:** All
### reboot-machine
**Type:** [user-action](#user-action)
**Description:** User has triggered a reboot of the machine.
**Machines:** All
### power-down-machine
**Type:** [user-action](#user-action)
**Description:** User has triggered the machine to power down.
**Machines:** All
### system-clock-change-init
**Type:** [user-action](#user-action)
**Description:** User has initiated a change to the system date, time and/or timezone. The current and requested values are specified with the "previousDatetime", "previousTimezone", "newDatetime" and "newTimezone" keys.
**Machines:** All
### system-clock-change-complete
**Type:** [user-action](#user-action)
**Description:** User has finished changing the system date, time and/or timezone. Success or failure is indicated by the disposition. The previous and requested values are specified with the "previousDatetime", "previousTimezone", "newDatetime" and "newTimezone" keys.
**Machines:** All
### diagnostic-init
**Type:** [user-action](#user-action)
**Description:** The user has started a hardware diagnostic.
**Machines:** All
### diagnostic-error
**Type:** [user-action](#user-action)
**Description:** An error occurred when running a diagnostic.
**Machines:** All
### diagnostic-complete
**Type:** [user-action](#user-action)
**Description:** The user has completed a hardware diagnostic.
**Machines:** All
### readiness-report-printed
**Type:** [user-action](#user-action)
**Description:** The user has printed an equipment readiness report.
**Machines:** All
### readiness-report-saved
**Type:** [user-action](#user-action)
**Description:** The user has saved an equipment readiness report.
**Machines:** All
### audio-device-detection-error
**Type:** [application-status](#application-status)
**Description:** Error while attempting to detect audio devices.
**Machines:** All
### audio-device-missing
**Type:** [application-status](#application-status)
**Description:** An expected audio device was not detected.
**Machines:** All
### audio-device-selected
**Type:** [application-status](#application-status)
**Description:** A default audio output device was selected.
**Machines:** All
### audio-device-selection-error
**Type:** [application-status](#application-status)
**Description:** Error while attempting to select a default audio output device.
**Machines:** All
### audio-volume-changed
**Type:** [application-status](#application-status)
**Description:** The volume level for an audio output device was changed.
**Machines:** All
### audio-volume-change-error
**Type:** [application-status](#application-status)
**Description:** Error while attempting to change the volume of an audio output device.
**Machines:** All
### audio-playback-error
**Type:** [application-status](#application-status)
**Description:** Error while attempting to play audio.
**Machines:** All
### unknown-error
**Type:** [application-status](#application-status)
**Description:** Machine encountered an unknown error.
**Machines:** All
### permission-denied
**Type:** [system-status](#system-status)
**Description:** Permission denied when performing a system action.
**Machines:** All
### parse-error
**Type:** [system-action](#system-action)
**Description:** A system action failed to parse data.
**Machines:** All
### database-connect-init
**Type:** [system-action](#system-action)
**Description:** Initiating connection to the database.
**Machines:** All
### database-connect-complete
**Type:** [system-action](#system-action)
**Description:** Database connection established. Success or failure indicated by disposition.
**Machines:** All
### database-create-init
**Type:** [system-action](#system-action)
**Description:** Initiating creation of the database.
**Machines:** All
### database-create-complete
**Type:** [system-action](#system-action)
**Description:** Database created and setup. Success or failure indicated by disposition.
**Machines:** All
### database-reset-init
**Type:** [system-action](#system-action)
**Description:** Initiating reset of the database.
**Machines:** All
### database-reset-complete
**Type:** [system-action](#system-action)
**Description:** Database reset. Success or failure indicated by disposition.
**Machines:** All
### database-schema-mismatch
**Type:** [system-action](#system-action)
**Description:** An existing database was created with a different schema than the currently running software expects. Outside of production the database is reset, but in production it is left untouched and the application refuses to start.
**Machines:** All
### file-read-error
**Type:** [system-action](#system-action)
**Description:** A system action failed to read a file from disk.
**Machines:** All
### dmverity-boot
**Type:** [system-status](#system-status)
**Description:** The system either successfully booted with dm-verity enabled or failed to do so, as indicated by the disposition.
**Machines:** All
### machine-boot-init
**Type:** [system-action](#system-action)
**Description:** The machine is beginning the boot process.
**Machines:** All
### machine-boot-complete
**Type:** [system-status](#system-status)
**Description:** The machine has completed the boot process.
**Machines:** All
### machine-shutdown-init
**Type:** [system-action](#system-action)
**Description:** The machine is beginning the shutdown process to power down or reboot, as indicated by the message.
**Machines:** All
### machine-shutdown-complete
**Type:** [system-status](#system-status)
**Description:** The machine has completed all the steps to shutdown and will now power down or reboot.
**Machines:** All
### usb-device-reconnect-attempted
**Type:** [system-action](#system-action)
**Description:** A message from the machine kernel about an application-initiated attempt to reconnect an externally-connected USB device.
**Machines:** All
### usb-device-change-detected
**Type:** [system-status](#system-status)
**Description:** A message from the machine kernel about an externally-connected USB device, usually when a new device is connected or disconnected.
**Machines:** All
### usb-port-status
**Type:** [system-status](#system-status)
**Description:** The status of the USB ports on the machine, either enabled or disabled.
**Machines:** All
### usb-ports-toggled
**Type:** [user-action](#user-action)
**Description:** The user has either enabled or disabled USB ports.
**Machines:** All
### info
**Type:** [system-status](#system-status)
**Description:** The process is reporting general status.
**Machines:** All
### heartbeat
**Type:** [system-status](#system-status)
**Description:** The process sent a heartbeat
**Machines:** All
### process-started
**Type:** [system-action](#system-action)
**Description:** A VotingWorks-authored process (eg. hardware daemon) has been started.
**Machines:** All
### process-terminated
**Type:** [system-action](#system-action)
**Description:** A VotingWorks-authored process (eg. hardware daemon) has been terminated.
**Machines:** All
### sudo-action
**Type:** [user-action](#user-action)
**Description:** A command was executed with sudo privileges.
**Machines:** All
### password-change
**Type:** [user-action](#user-action)
**Description:** A password change was executed.
**Machines:** All
### save-configuration-package-init
**Type:** [user-action](#user-action)
**Description:** Saving the configuration package is initiated.
**Machines:** vx-admin
### save-configuration-package-complete
**Type:** [user-action](#user-action)
**Description:** Saving the configuration package completed, success or failure is indicated by the disposition.
**Machines:** vx-admin
### smart-card-program-init
**Type:** [user-action](#user-action)
**Description:** A smart card is being programmed. The new smart card user role is indicated by the programmedUserRole key.
**Machines:** vx-admin
### smart-card-program-complete
**Type:** [user-action](#user-action)
**Description:** A smart card has been programmed (or failed to be programmed). The new smart card user role is indicated by the programmedUserRole key.
**Machines:** vx-admin
### smart-card-unprogram-init
**Type:** [user-action](#user-action)
**Description:** A smart card is being unprogrammed. The current smart card user role is indicated by the programmedUserRole key.
**Machines:** vx-admin
### smart-card-unprogram-complete
**Type:** [user-action](#user-action)
**Description:** A smart card has been unprogrammed (or failed to be unprogrammed). The previous (or current in the case of failure) smart card user role is indicated by the previousProgrammedUserRole key (or programmedUserRole key in the case of failure).
**Machines:** vx-admin
### list-cast-vote-record-exports-on-usb-drive
**Type:** [user-action](#user-action)
**Description:** Cast vote record exports on the inserted USB drive were listed.
**Machines:** vx-admin
### import-cast-vote-records-init
**Type:** [user-action](#user-action)
**Description:** Cast vote records are being imported from a USB drive.
**Machines:** vx-admin
### import-cast-vote-records-mark-score-distribution
**Type:** [user-action](#user-action)
**Description:** Cast vote records have been imported and the associated mark scores have been consolidated into a distribution map.
**Machines:** vx-admin
### import-cast-vote-records-complete
**Type:** [user-action](#user-action)
**Description:** Cast vote records have been imported from a USB drive (or failed to be imported). Success or failure indicated by disposition.
**Machines:** vx-admin
### delete-cvr-file-init
**Type:** [user-action](#user-action)
**Description:** Cast vote records from a single import are being deleted.
**Machines:** vx-admin
### delete-cvr-file-complete
**Type:** [user-action](#user-action)
**Description:** Cast vote records from a single import have been deleted (or failed to be deleted). Success or failure indicated by disposition.
**Machines:** vx-admin
### clear-imported-cast-vote-records-init
**Type:** [user-action](#user-action)
**Description:** Imported cast vote records are being cleared.
**Machines:** vx-admin
### clear-imported-cast-vote-records-complete
**Type:** [user-action](#user-action)
**Description:** Imported cast vote records have been cleared (or failed to be cleared). Success or failure indicated by disposition.
**Machines:** vx-admin
### manual-tally-data-edited
**Type:** [user-action](#user-action)
**Description:** User added or edited manually entered tally data to be included in the results alongside loaded CVR files.
**Machines:** vx-admin
### manual-tally-data-removed
**Type:** [user-action](#user-action)
**Description:** User removed manual tally data that was previously entered.
**Machines:** vx-admin
### election-results-reporting-tally-file-imported
**Type:** [user-action](#user-action)
**Description:** User imported an Election Results Reporting file with tally data to be included in the results alongside loaded CVR files.
**Machines:** vx-admin
### marked-tally-results-official
**Type:** [user-action](#user-action)
**Description:** User marked the tally results as official. This disables loading more CVR files or editing manual tally data.
**Machines:** vx-admin
### election-report-previewed
**Type:** [user-action](#user-action)
**Description:** Report previewed by the user.
**Machines:** vx-admin
### election-report-printed
**Type:** [user-action](#user-action)
**Description:** Report printed by the user.
**Machines:** vx-admin
### write-in-adjudicated
**Type:** [user-action](#user-action)
**Description:** User adjudicated a write-in.
**Machines:** vx-admin
### qualified-write-in-candidate-updated
**Type:** [user-action](#user-action)
**Description:** User updated a qualified write-in candidate.
**Machines:** vx-admin
### backup-create-init
**Type:** [user-action](#user-action)
**Description:** Creating a backup of the machine data is initiated.
**Machines:** vx-admin
### backup-create-complete
**Type:** [user-action](#user-action)
**Description:** Creating a backup completed, success or failure is indicated by the disposition.
**Machines:** vx-admin
### backup-restore-init
**Type:** [user-action](#user-action)
**Description:** Restoring the machine data from a backup is initiated.
**Machines:** vx-admin
### backup-restore-complete
**Type:** [user-action](#user-action)
**Description:** Restoring from a backup completed, success or failure is indicated by the disposition.
**Machines:** vx-admin
### backup-restore-interrupted
**Type:** [system-status](#system-status)
**Description:** A restore was interrupted before it finished, leaving the workspace holding neither the data it had nor the data it was being given. What it left behind is discarded, since a restore only ever claims a workspace that held nothing worth keeping.
**Machines:** vx-admin
### backup-restore-machine-mismatch
**Type:** [user-action](#user-action)
**Description:** User is restoring a backup whose machine ID differs from the current machine's ID.
**Machines:** vx-admin
### clear-ballot-data-init
**Type:** [user-action](#user-action)
**Description:** User has initiated clearing ballot data in the current application.
**Machines:** vx-central-scan
### clear-ballot-data-complete
**Type:** [user-action](#user-action)
**Description:** User has finished clearing ballot data in the given application. Success or failure is indicated by the disposition.
**Machines:** vx-central-scan
### delete-cvr-batch-init
**Type:** [user-action](#user-action)
**Description:** User has initiated deleting a scanning batch. Number of ballots in batch specified by keep `numberOfBallotsInBatch`. Batch ID specified by `batchId`
**Machines:** vx-central-scan
### delete-cvr-batch-complete
**Type:** [user-action](#user-action)
**Description:** User has completed deleting a scanning batch. Number of ballots in batch specified by keep `numberOfBallotsInBatch`. Batch ID specified by `batchId`.
**Machines:** vx-central-scan
### incomplete-batches-discarded
**Type:** [application-action](#application-action)
**Description:** Batches left incomplete when the application stopped were discarded at startup. Counts specified by `batchCount` and `sheetCount`. The discarded sheets must be rescanned.
**Machines:** vx-central-scan
### fujitsu-scan-init
**Type:** [application-action](#application-action)
**Description:** Application is initiating a new scanning batch on the fujitsu scanner.
**Machines:** vx-central-scan
### fujitsu-scan-sheet-scanned
**Type:** [application-status](#application-status)
**Description:** A scanned image has returned while scanning from a fujitsu scanner, or an error was seen while scanning. Success or failure indicated by disposition.
**Machines:** vx-central-scan
### fujitsu-scan-batch-complete
**Type:** [application-status](#application-status)
**Description:** A batch of sheets has completed scanning on the fujitsu scanner.
**Machines:** vx-central-scan
### fujitsu-scan-message
**Type:** [application-status](#application-status)
**Description:** Message from the driver handling the fujitsu scanner regarding scanning progress.
**Machines:** vx-central-scan
### imprinter-status
**Type:** [application-status](#application-status)
**Description:** Indicates the status of the imprinter, namely whether or not it is registering as attached.
**Machines:** vx-central-scan
### imprinting-toggled
**Type:** [user-action](#user-action)
**Description:** User has enabled or disabled imprinting on scanned ballots
**Machines:** vx-central-scan
### double-feed-ejection-toggled
**Type:** [user-action](#user-action)
**Description:** User has enabled or disabled sending double-fed sheets to the scanner's rear output tray
**Machines:** vx-central-scan
### central-scan-network-status
**Type:** [application-status](#application-status)
**Description:** A status message indicating an update to the network, such as host discovery, client connection changes, or error states.
**Machines:** vx-central-scan
### configuration-package-load-from-usb-complete
**Type:** [user-action](#user-action)
**Description:** The configuration package has been read from the USB drive. Success or failure indicated by disposition.
**Machines:** vx-central-scan, vx-scan, vx-mark, vx-mark-scan
### export-cast-vote-records-init
**Type:** [user-action](#user-action)
**Description:** Cast vote records are being exported to a USB drive.
**Machines:** vx-central-scan, vx-scan
### export-cast-vote-records-complete
**Type:** [user-action](#user-action)
**Description:** Cast vote records have been exported to a USB drive (or failed to be exported).
**Machines:** vx-central-scan, vx-scan
### polls-opened
**Type:** [user-action](#user-action)
**Description:** User has opened the polls.
**Machines:** vx-mark, vx-scan, vx-mark-scan
### voting-paused
**Type:** [user-action](#user-action)
**Description:** User has paused voting and polls are now paused.
**Machines:** vx-mark, vx-scan, vx-mark-scan
### voting-resumed
**Type:** [user-action](#user-action)
**Description:** User has resumed voting and polls are now open.
**Machines:** vx-mark, vx-scan, vx-mark-scan
### polls-closed
**Type:** [user-action](#user-action)
**Description:** User has closed the polls.
**Machines:** vx-mark, vx-scan, vx-mark-scan
### reset-polls-to-paused
**Type:** [user-action](#user-action)
**Description:** User has reset the polls from closed to paused.
**Machines:** vx-mark, vx-scan, vx-mark-scan
### ballot-box-emptied
**Type:** [user-action](#user-action)
**Description:** Poll worker confirmed that they emptied the ballot box.
**Machines:** vx-mark-scan
### polling-place-changed
**Type:** [user-action](#user-action)
**Description:** User has changed the polling place setting.
**Machines:** vx-mark, vx-scan, vx-mark-scan
### scanner-batch-started
**Type:** [system-action](#system-action)
**Description:** The scanner has started a new batch.
**Machines:** vx-scan, vx-central-scan
### scanner-batch-ended
**Type:** [system-action](#system-action)
**Description:** The scanner has ended the current batch.
**Machines:** vx-scan, vx-central-scan
### scanner-state-machine-event
**Type:** [application-action](#application-action)
**Description:** Scanner state machine received an event.
**Machines:** vx-scan, vx-central-scan
### scanner-state-machine-transition
**Type:** [application-status](#application-status)
**Description:** Scanner state machine transitioned states.
**Machines:** vx-scan, vx-central-scan
### lifetime-sheet-count-increment-error
**Type:** [system-status](#system-status)
**Description:** The persistent lifetime count of accepted sheets could not be incremented.
**Machines:** vx-scan, vx-central-scan
### lifetime-sheet-count-read-error
**Type:** [system-status](#system-status)
**Description:** The persistent lifetime count of accepted sheets could not be read.
**Machines:** vx-scan, vx-central-scan
### sound-toggled
**Type:** [application-status](#application-status)
**Description:** Sounds on the precinct scanner were toggled on or off as indicated.
**Machines:** vx-scan
### double-sheet-toggled
**Type:** [application-status](#application-status)
**Description:** Double sheet detection toggled on or off as indicated.
**Machines:** vx-scan
### continuous-export-toggled
**Type:** [application-status](#application-status)
**Description:** Continuous export paused or resumed as indicated.
**Machines:** vx-scan
### mark-scan-state-machine-event
**Type:** [system-status](#system-status)
**Description:** Event fired by the mark-scan state machine.
**Machines:** vx-mark-scan
### pat-device-error
**Type:** [system-status](#system-status)
**Description:** VxMarkScan encountered an error with the built-in PAT device port or the device itself
**Machines:** vx-mark-scan
### paper-handler-state-machine-transition
**Type:** [application-status](#application-status)
**Description:** Precinct print/scan BMD state machine transitioned states.
**Machines:** vx-mark-scan
### vote-cast
**Type:** [user-action](#user-action)
**Description:** Vote was cast on a BMD.
**Machines:** vx-mark-scan
### ballot-invalidated
**Type:** [user-action](#user-action)
**Description:** A vote was canceled during verification.
**Machines:** vx-mark-scan
### poll-worker-confirmed-ballot-removal
**Type:** [user-action](#user-action)
**Description:** A poll worker confirmed the invalid ballot was removed during ballot invalidation.
**Machines:** vx-mark-scan
### blank-sheet-interpretation
**Type:** [system-status](#system-status)
**Description:** Interpretation of a printed ballot was blank.
**Machines:** vx-mark-scan
### paper-handler-connection
**Type:** [system-status](#system-status)
**Description:** Connection to paper handler device was resolved.
**Machines:** vx-mark-scan
### create-virtual-uinput-device-init
**Type:** [system-action](#system-action)
**Description:** A hardware daemon attempted to create a uinput virtual device.
**Machines:** vx-mark-scan
### create-virtual-uinput-device-complete
**Type:** [system-action](#system-action)
**Description:** A hardware daemon finished creating a uinput virtual device.
**Machines:** vx-mark-scan
### connect-to-gpio-pin-init
**Type:** [system-action](#system-action)
**Description:** mark-scan PAT daemon initiated connection a specific GPIO pin.
**Machines:** vx-mark-scan
### connect-to-gpio-pin-complete
**Type:** [system-action](#system-action)
**Description:** mark-scan PAT daemon completed connection a specific GPIO pin.
**Machines:** vx-mark-scan
### connect-to-pat-input-init
**Type:** [system-action](#system-action)
**Description:** mark-scan PAT daemon initiated connection to the PAT device input.
**Machines:** vx-mark-scan
### connect-to-pat-input-complete
**Type:** [system-action](#system-action)
**Description:** mark-scan PAT daemon completed connection to the PAT device input.
**Machines:** vx-mark-scan
### controller-connection-init
**Type:** [system-action](#system-action)
**Description:** mark-scan controller daemon initiated connection to the accessible controller.
**Machines:** vx-mark-scan
### controller-connection-complete
**Type:** [system-action](#system-action)
**Description:** mark-scan controller daemon completed connection to the accessible controller.
**Machines:** vx-mark-scan
### controller-handshake-init
**Type:** [system-action](#system-action)
**Description:** mark-scan controller daemon initiated handshake with controller.
**Machines:** vx-mark-scan
### controller-handshake-complete
**Type:** [system-action](#system-action)
**Description:** mark-scan controller daemon received handshake response from controller.
**Machines:** vx-mark-scan
### error-setting-sigint-handler
**Type:** [system-status](#system-status)
**Description:** mark-scan controller daemon encountered an error when setting SIGINT handler.
**Machines:** vx-mark-scan
### unexpected-hardware-device-response
**Type:** [system-status](#system-status)
**Description:** A connected hardware device returned an unexpected response.
**Machines:** vx-pollbook
### no-pid
**Type:** [system-status](#system-status)
**Description:** No PID was readable from PID file, or PID file did not exist.
**Machines:** vx-mark-scan
### signed-hash-validation-init
**Type:** [user-action](#user-action)
**Description:** Initiating signed hash validation.
**Machines:** All
### signed-hash-validation-complete
**Type:** [user-action](#user-action)
**Description:** Signed hash validation completed. Success or failure indicated by disposition.
**Machines:** All
### background-task-started
**Type:** [system-status](#system-status)
**Description:** A background task has started.
**Machines:** All
### background-task-completed
**Type:** [system-status](#system-status)
**Description:** A background task has completed.
**Machines:** All
### background-task-failure
**Type:** [system-status](#system-status)
**Description:** A background task has failed.
**Machines:** All
### background-task-success
**Type:** [system-status](#system-status)
**Description:** A background task has succeeded.
**Machines:** All
### background-task-cancelled
**Type:** [system-status](#system-status)
**Description:** A background task has been cancelled.
**Machines:** All
### background-task-status
**Type:** [system-status](#system-status)
**Description:** A background task has reported an arbitrary status.
**Machines:** All
### api-call
**Type:** [application-action](#application-action)
**Description:** An API call was made.
**Machines:** vx-hub
### socket-client-connect-init
**Type:** [application-action](#application-action)
**Description:** An application attempted to connect a client to a socket.
**Machines:** All
### socket-client-connected
**Type:** [application-status](#application-status)
**Description:** An attempt by an application to connect to a socket was resolved.
**Machines:** All
### socket-client-disconnected
**Type:** [application-status](#application-status)
**Description:** A socket client was disconnected.
**Machines:** All
### socket-client-error
**Type:** [application-status](#application-status)
**Description:** An error was reported by a socket client.
**Machines:** All
### socket-server-bind
**Type:** [application-action](#application-action)
**Description:** A process attempted to bind a socket.
**Machines:** All
### socket-server-close
**Type:** [application-action](#application-action)
**Description:** A socket server was closed.
**Machines:** All
### socket-server-awaiting-client
**Type:** [application-status](#application-status)
**Description:** A socket server is awaiting a client.
**Machines:** All
### socket-server-error
**Type:** [application-status](#application-status)
**Description:** An error was reported by a socket server.
**Machines:** All
### barcode-scanned
**Type:** [application-status](#application-status)
**Description:** A barcode was scanned.
**Machines:** All
### pollbook-network-status
**Type:** [application-status](#application-status)
**Description:** A status message indicating an update to the pollbook network.
**Machines:** vx-pollbook
### pollbook-configuration-status
**Type:** [application-status](#application-status)
**Description:** A status message indicating an update to the pollbook configuration.
**Machines:** vx-pollbook
### pollbook-paper-backup-status
**Type:** [application-status](#application-status)
**Description:** A status message indicating an update to the pollbook paper backup.
**Machines:** vx-pollbook
### navigation-page-change
**Type:** [application-status](#application-status)
**Description:** A status message indicating change to the frontend navigation page.
**Machines:** All
### pollbook-duplicate-check-in-detected
**Type:** [application-status](#application-status)
**Description:** More then one check in event (ignoring undone checkins) for the same voter was detected in the system.
**Machines:** vx-pollbook
### data-check-on-startup
**Type:** [application-status](#application-status)
**Description:** Whether election results or scanned ballot data is present in the database at machine startup.
**Machines:** vx-central-scan, vx-admin
### set-ballot-casting-mode
**Type:** [user-action](#user-action)
**Description:** A user has changed the ballot casting mode.
**Machines:** vx-scan
### admin-network-status
**Type:** [application-status](#application-status)
**Description:** A status message indicating an update to the multi-station admin network, such as host discovery, client connection changes, or multiple host detection.
**Machines:** vx-admin
### admin-machine-mode-changed
**Type:** [user-action](#user-action)
**Description:** A user changed the VxAdmin machine mode between host and client.
**Machines:** vx-admin
### admin-client-adjudication-toggled
**Type:** [user-action](#user-action)
**Description:** A user enabled or disabled multi-station client adjudication.
**Machines:** vx-admin
### admin-ballot-claimed
**Type:** [application-action](#application-action)
**Description:** A ballot was claimed for adjudication by a client machine.
**Machines:** vx-admin
### admin-ballot-adjudication-complete
**Type:** [application-action](#application-action)
**Description:** A client machine completed adjudication of a ballot and resolved it.
**Machines:** vx-admin
### admin-ballot-released
**Type:** [application-action](#application-action)
**Description:** A claimed ballot was released back to the adjudication queue.
**Machines:** vx-admin
### admin-ballot-escalated
**Type:** [application-action](#application-action)
**Description:** A client machine escalated a ballot for election manager review on the host, releasing its claim.
**Machines:** vx-admin
### admin-adjudication-proxy-error
**Type:** [application-status](#application-status)
**Description:** A client adjudication proxy request failed because the host is not connected.
**Machines:** vx-admin
### admin-contest-adjudicated
**Type:** [application-action](#application-action)
**Description:** A contest on a ballot was adjudicated.
**Machines:** vx-admin
### low-disk-space
**Type:** [system-status](#system-status)
**Description:** Free disk space is low.
**Machines:** All
### live-report-viewed
**Type:** [application-action](#application-action)
**Description:** A user viewed the live reporting QR Code.
**Machines:** vx-admin, vx-scan
### admin-restore-mode-scheduled
**Type:** [user-action](#user-action)
**Description:** A user arranged for VxAdmin to start in restore mode on its next boot, where a backup can be restored.
**Machines:** vx-admin
### admin-restore-mode-entered
**Type:** [system-status](#system-status)
**Description:** VxAdmin started in restore mode, as arranged on the previous boot. It serves no election data until it is rebooted.
**Machines:** vx-admin
### election-definition-created
**Type:** [user-action](#user-action)
**Description:** A user created a new election definition to design.
**Machines:** vx-admin
### election-definition-info-updated
**Type:** [user-action](#user-action)
**Description:** A user edited the election info (title, date, type, state, jurisdiction, seal, signature or languages) of the election definition being designed.
**Machines:** vx-admin
### election-definition-districts-updated
**Type:** [user-action](#user-action)
**Description:** A user added, renamed or deleted districts in the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### election-definition-precinct-created
**Type:** [user-action](#user-action)
**Description:** A user added a precinct to the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### election-definition-precinct-updated
**Type:** [user-action](#user-action)
**Description:** A user edited a precinct (name, splits, districts or registered voter counts) in the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### election-definition-precinct-deleted
**Type:** [user-action](#user-action)
**Description:** A user deleted a precinct from the election definition being designed.
**Machines:** vx-admin
### election-definition-polling-place-saved
**Type:** [user-action](#user-action)
**Description:** A user added or edited a polling place (name, type or precincts) in the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### election-definition-polling-place-deleted
**Type:** [user-action](#user-action)
**Description:** A user deleted a polling place from the election definition being designed.
**Machines:** vx-admin
### election-definition-parties-updated
**Type:** [user-action](#user-action)
**Description:** A user added, edited or deleted parties in the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### translations-file-saved
**Type:** [user-action](#user-action)
**Description:** A user saved a translations file for the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### translations-file-loaded
**Type:** [user-action](#user-action)
**Description:** A user loaded a translations file for the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### audio-files-saved
**Type:** [user-action](#user-action)
**Description:** A user saved audio files for the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### audio-files-loaded
**Type:** [user-action](#user-action)
**Description:** A user loaded audio files for the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### election-definition-contest-created
**Type:** [user-action](#user-action)
**Description:** A user added a contest to the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### election-definition-contest-updated
**Type:** [user-action](#user-action)
**Description:** A user edited a contest in the election definition being designed, or failed to. Success or failure indicated by disposition.
**Machines:** vx-admin
### election-definition-contests-reordered
**Type:** [user-action](#user-action)
**Description:** A user reordered the contests in the election definition being designed.
**Machines:** vx-admin
### election-definition-contest-deleted
**Type:** [user-action](#user-action)
**Description:** A user deleted a contest from the election definition being designed.
**Machines:** vx-admin
### election-definition-ballot-layout-settings-updated
**Type:** [user-action](#user-action)
**Description:** A user changed the ballot paper size or density of the election definition being designed.
**Machines:** vx-admin
### election-definition-ballot-proof-viewed
**Type:** [user-action](#user-action)
**Description:** A user viewed a proof of a ballot in the election definition being designed.
**Machines:** vx-admin
### election-definition-ballot-proof-printed
**Type:** [user-action](#user-action)
**Description:** A user printed a proof of a ballot in the election definition being designed.
**Machines:** vx-admin
### election-definition-finalized
**Type:** [user-action](#user-action)
**Description:** A user finalized the election definition being designed, which locks it from editing and starts rendering its ballots and building the election package that VxAdmin is then configured with.
**Machines:** vx-admin
### election-definition-election-package-built
**Type:** [application-status](#application-status)
**Description:** VxAdmin finished rendering the ballots and building the election package for a finalized election definition, or failed to, in which case the election definition can be edited again.
**Machines:** vx-admin
### election-definition-discarded
**Type:** [user-action](#user-action)
**Description:** A user discarded the election definition being designed.
**Machines:** vx-admin
### registered-voter-counts-updated
**Type:** [user-action](#user-action)
**Description:** User edited registered voter counts after election configuration.
**Machines:** vx-admin