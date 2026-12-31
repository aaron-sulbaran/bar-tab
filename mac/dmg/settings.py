# What dmgbuild makes the disk image from. Usage: mac/dmg/build.sh
import os
here = defines["here"]  # noqa: F821, dmgbuild puts it there
app = os.path.join(here, "..", "build", "Bar Tab.app")
files, symlinks = [app], {"Applications": "/Applications"}
icon = os.path.join(app, "Contents", "Resources", "BarTab.icns")
background = os.path.join(here, "background.png")  # its @2x is taken along
format, filesystem = "ULFO", "HFS+"
window_rect = ((240, 240), (640, 484))  # the title bar included
default_view, show_icon_preview = "icon-view", False
show_status_bar = show_tab_view = show_toolbar = show_pathbar = show_sidebar = False
icon_size, text_size, label_pos, arrange_by = 112, 13, "bottom", None
icon_locations = {"Bar Tab.app": (180, 176), "Applications": (460, 176)}
