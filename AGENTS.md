# Adding a cat to DesktopPet
Users add their own cat from photos with an AI assistant (the "photos with AI" tab on the Add a cat page); the assistant follows `docs/ADD_A_CAT.md` (packaged as `kit/ADD_A_CAT.md` next to the tools).
In one line: set up the Python venv, pick the clearest photo per pose, cut them out with `tools/make_cutout.py` / `make_walk.py --cat-dir <dir>`, write `pixel` in `cat.json`, run `npm run validate-cat -- <dir>`, then tell the user to press RELOAD CATS.
