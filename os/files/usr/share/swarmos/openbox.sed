# Browser windows fill the screen, in a dark frame.
s#</applications>#  <application class="Swarm*" type="normal"><maximized>yes</maximized></application>\n  <application class="swarm*" type="normal"><maximized>yes</maximized></application>\n</applications>#
s#<name>Clearlooks</name>#<name>Onyx</name>#
# With more than one screen, a window opens where the pointer is, which is where its menu was opened.
s#<monitor>Primary</monitor>#<monitor>Mouse</monitor>#
# The Windows key and Shift with an arrow puts a window on the next screen, as large as it was: a full one fills that screen.
/<keybind key="W-S-\(Left\|Right\)">/,/<\/keybind>/d
s#</keyboard>#  <keybind key="W-S-Left"><action name="MoveResizeTo"><monitor>prev</monitor></action></keybind>\n  <keybind key="W-S-Right"><action name="MoveResizeTo"><monitor>next</monitor></action></keybind>\n</keyboard>#
# Windows side by side: the Windows key with an arrow puts one on that half of the screen, up fills the screen, down undoes it.
s#</keyboard>#  <keybind key="W-Left"><action name="UnmaximizeFull"/><action name="MoveResizeTo"><x>0</x><y>0</y><width>50%</width><height>100%</height></action></keybind>\n  <keybind key="W-Right"><action name="UnmaximizeFull"/><action name="MoveResizeTo"><x>-0</x><y>0</y><width>50%</width><height>100%</height></action></keybind>\n  <keybind key="W-Up"><action name="MaximizeFull"/></keybind>\n  <keybind key="W-Down"><action name="UnmaximizeFull"/></keybind>\n</keyboard>#
# The Windows key with L locks the screen.
s#</keyboard>#  <keybind key="W-l"><action name="Execute"><command>/usr/lib/swarmos/lock --say</command></action></keybind>\n</keyboard>#
