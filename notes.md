# Development notes (for report.pdf)

- 4 Dec: Copied step10.js to the project root as main.js = imports broke; changed '../lib.js' to './lib.js'. Replaced the step menu in index.html with one <script type="module" src="main.js">.
- seam screenshot
- "Planet hidden behind sky dome (r=1500 < 8000) = sky drawn first with depthWrite=false, renderOrder=-1."
- "Star invisible = was placed 200 units from planet centre (inside r=600); fixed to 8000."
- "Engines added to hull instead of wing accidentally, so appeared next to the body: fixed by adding them to the wings"