# Browser windows fill the screen, in a dark frame.
s#</applications>#  <application class="Swarm*" type="normal"><maximized>yes</maximized></application>\n  <application class="swarm*" type="normal"><maximized>yes</maximized></application>\n</applications>#
s#<name>Clearlooks</name>#<name>Onyx</name>#
# Windows side by side: the Windows key with an arrow puts one on that half of the screen, up fills the screen, down undoes it.
s#</keyboard>#  <keybind key="W-Left"><action name="UnmaximizeFull"/><action name="MoveResizeTo"><x>0</x><y>0</y><width>50%</width><height>100%</height></action></keybind>\n  <keybind key="W-Right"><action name="UnmaximizeFull"/><action name="MoveResizeTo"><x>-0</x><y>0</y><width>50%</width><height>100%</height></action></keybind>\n  <keybind key="W-Up"><action name="MaximizeFull"/></keybind>\n  <keybind key="W-Down"><action name="UnmaximizeFull"/></keybind>\n</keyboard>#
