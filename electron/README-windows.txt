VOIDSTRIKE - test build for Windows (64-bit)

Thank you for testing. This build is for a single player match against bots.
It needs no internet, no installer and no admin rights.


START THE GAME
1. Right-click the zip, choose "Extract All", and open the new folder.
   Do not start the game from inside the zip.
2. Double-click Voidstrike.exe.
3. Windows shows a blue box: "Windows protected your PC", unknown publisher.
   This is expected: the build is not signed yet.
   Click "More info", then "Run anyway".
   If there is no "Run anyway": right-click the zip, Properties, tick "Unblock",
   OK, and extract it again.
4. If the antivirus still blocks it, stop and tell us what it said.

To remove the game, delete the folder. Settings and the log are in
%APPDATA%\Voidstrike, which you can delete too.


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
1. A screenshot in the middle of a fight with F3 on (Windows key + Shift + S).
   It shows the frames per second, the worst frame and the GPU model.
2. Did it feel smooth? If not, what was happening at that moment?
   Settings has a graphics quality choice: say which one you used.
3. Did you hear the menu music before you pressed anything? Sound in the match?
4. Did a controller work? Which one, by cable or Bluetooth? Did it rumble?
5. Do the ships look detailed, with panels and markings? A photo is enough.
6. Any crash, freeze or odd thing, and what you did just before.
7. The diagnostics report: press F8 (or open Settings and choose Diagnostics ->
   Save report). It saves one zip file (voidstrike-report-<date-time>.zip) to
   your Desktop and opens it in Explorer, with the logs, GPU/WebGL info, and a
   screenshot of the window. Send that zip back to us.

FOR DEVELOPERS
Launch with --debug-port=9222 to enable Chromium remote debugging on 127.0.0.1
only (off by default):
  Voidstrike.exe --debug-port=9222
