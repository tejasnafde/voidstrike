VOIDSTRIKE - test build for Linux (Ubuntu, x86_64)

Thank you for testing. This build is for a single player match against bots.
It needs no internet and no installer. This build was packaged on macOS and
has not been launched on Linux yet, so please tell us first of all whether it
starts.

Two files are available for x86_64 Linux:
  Voidstrike-...-linux-x86_64.AppImage  Single file; needs FUSE (libfuse2).
  Voidstrike-...-linux-x64.tar.gz       Unpacked archive; use this if FUSE is
                                        not installed or the AppImage will not
                                        mount.


START THE GAME (AppImage)
1. Mark the file executable and run it from a terminal:
     chmod +x Voidstrike-*-linux-x86_64.AppImage
     ./Voidstrike-*-linux-x86_64.AppImage
2. Ubuntu 22.04 and later do not include FUSE 2 by default. If you see
   "dlopen(): error loading libfuse.so.2", either install FUSE 2:
     Ubuntu 24.04+:  sudo apt install libfuse2t64
     Ubuntu 22.04:   sudo apt install libfuse2
   or use the tar.gz archive instead (no FUSE needed).


START THE GAME (tar.gz fallback)
1. Unpack the archive and run the binary inside:
     tar -xzf Voidstrike-*-linux-x64.tar.gz
     cd Voidstrike-*-linux-x64
     ./voidstrike


UBUNTU 24.04 SANDBOX NOTE
Ubuntu 24.04 restricts unprivileged user namespaces via AppArmor, which can
stop Chromium's sandbox from starting in an AppImage or unpacked folder with
an error like "The SUID sandbox helper binary was found, but is not configured
correctly" or a trap/crash on startup.

You have two options:
  A. Keep the Chromium OS sandbox enabled (tar.gz build only):
       sudo chown root:root chrome-sandbox
       sudo chmod 4755 chrome-sandbox
       ./voidstrike
  B. Run without the OS sandbox for testing (AppImage or tar.gz):
       ./Voidstrike-*-linux-x86_64.AppImage --no-sandbox
       # or: ./voidstrike --no-sandbox
     Be aware that --no-sandbox turns off Chromium's OS-level process sandbox.
     The game page still runs with context isolation, a strict Content Security
     Policy, no Node access, and no network fetches in solo mode.

To remove the game, delete the AppImage or unpacked folder. Settings and the
log are in ~/.config/Voidstrike, which you can delete too.


GPU AND DISPLAY NOTES
- The game uses Electron's default X11/XWayland backend because pointer lock
  for mouse flight is more reliable there than under native Wayland.
- On dual-GPU laptops (Intel + NVIDIA), if F3 shows the integrated GPU instead
  of the NVIDIA card, launch with:
    __NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia ./voidstrike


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

  F11 or Alt+Enter   full screen on and off (also in Settings, Display)
  F3                 frames per second and GPU name on and off
  F8                 save diagnostics report zip to Desktop

If you have a controller, connect it before or during the game and press any
button once so the game sees it.


WHAT TO SEND BACK
1. Your Ubuntu version, desktop (X11 or Wayland), and whether you ran the
   AppImage or tar.gz (and whether you needed --no-sandbox or chrome-sandbox).
2. A screenshot in the middle of a fight with F3 on (Print Screen).
   It shows the frames per second, the worst frame and the GPU model.
3. Did it feel smooth? If not, what was happening at that moment?
   Settings has a graphics quality choice: say which one you used.
4. Did you hear the menu music before you pressed anything? Sound in the match?
5. Did mouse pointer lock and F11 / Alt+Enter full screen work properly?
6. Did a controller work? Which one, by cable or Bluetooth? Did it rumble?
7. Do the ships look detailed, with panels and markings? A photo is enough.
8. Any crash, freeze or odd thing, and what you did just before.
9. The diagnostics report: press F8 (or open Settings and choose Diagnostics ->
   Save report). It saves one zip file (voidstrike-report-<date-time>.zip) to
   your Desktop (or ~/.config/Voidstrike if Desktop does not exist), with the
   logs, GPU/WebGL info, and a screenshot of the window. Send that zip back to us.

FOR DEVELOPERS
Launch with --debug-port=9222 to enable Chromium remote debugging on 127.0.0.1
only (off by default):
  ./voidstrike --debug-port=9222
