VOIDSTRIKE - test build for macOS

Thank you for testing. This build is for a single player match against bots.
It needs no internet and no admin rights.

Two files, take the one for your Mac (Apple menu, About This Mac):
  mac-arm64   Apple silicon: the chip is an M1 or later
  mac-x64     Intel processor. This one has never been started by us, so please
              tell us first of all whether it opens.


START THE GAME
1. Double-click the zip, then drag Voidstrike.app to any folder.
2. Double-click it. If macOS asks whether to open it, click Open: that is all.
   A test build that is not signed by a known developer is blocked at first.
   Then do this once:
   Up to macOS 14:  right-click the app, choose Open, then Open again.
   macOS 15 and up: double-click it once and close the message. Then open
   System Settings, Privacy & Security, scroll down and click "Open Anyway".
3. If macOS says the app "is damaged", the file is most likely fine: a zip sent
   over chat or the web is marked as downloaded, and unsigned apps then get this
   message. Open Terminal, type the line below with a space at the end, drag the
   app into the window, and press Enter:
     xattr -dr com.apple.quarantine 
   Do this only for a copy you got from us directly.

To remove the game, delete the app. Settings and the log are in
~/Library/Application Support/Voidstrike, which you can delete too.


PLAY A MATCH
Choose "Fly solo", then "Launch". Leave the options as they are the first time.
You start in your flagship's hangar: hold the throttle up and fly out.
In flight, click once so the game takes the mouse.
Fleet Assault: destroy the three shield generators on the enemy flagship,
then its hull. You come back a few seconds after you are shot down.

                  Keyboard and mouse    Xbox controller (PlayStation)
  Steer           Mouse                 Right stick
  Throttle        W / S                 Left stick up / down
  Roll            A / D                 Left stick left / right
  Fire guns       Left click            RT (R2)
  Launch missile  Right click           LT (L2)
  Next target     T                     X (Square)
  Boost           Shift                 A (Cross)
  Brake           Space                 B (Circle)
  Evade           Q / E                 LB / RB (L1 / R1)
  Scoreboard      Tab                   View (Create)
  Pause menu      Esc                   Menu (Options)

  Ctrl+Cmd+F or Option+Enter   full screen on and off (also in Settings, Display)
  F3                           frames per second and GPU name on and off
  F8                           save diagnostics report zip to Desktop
  Cmd+Q                        quit

On a Mac keyboard, F3 may need the Fn key held as well.

If you have a controller, connect it before or during the game and press any
button once so the game sees it.


WHAT TO SEND BACK
1. A screenshot in the middle of a fight with F3 on (Cmd + Shift + 3).
   It shows the frames per second, the worst frame and the GPU model.
2. Your Mac model and macOS version. Did it feel smooth? If not, what was
   happening at that moment? Say which graphics quality you used in Settings.
3. Did you hear the menu music before you pressed anything? Sound in the match?
4. Did a controller work? Which one, by cable or Bluetooth? Did it rumble?
5. Do the ships look detailed, with panels and markings? A photo is enough.
6. Any crash, freeze or odd thing, and what you did just before.
7. The diagnostics report: press F8 (or choose Help -> "Save diagnostics report",
   or Settings -> Diagnostics -> Save report). It saves one zip file
   (voidstrike-report-<date-time>.zip) to your Desktop and reveals it in Finder,
   with the logs, GPU/WebGL info, and a screenshot of the window. Send that zip
   back to us.

FOR DEVELOPERS
Launch with --debug-port=9222 to enable Chromium remote debugging on 127.0.0.1
only (off by default):
  open -a Voidstrike.app --args --debug-port=9222
