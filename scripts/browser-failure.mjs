import { mkdir, writeFile } from "node:fs/promises";

// Opt in only on the synthetic CI fixtures. Never capture storage or cookies.
export async function saveBrowserFailure(cdp, suite) {
  const dir = process.env.BROWSER_FAILURE_DIR;
  if (!dir || !cdp) return;
  let timer;
  try {
    await Promise.race([
      (async () => {
        await mkdir(dir, {recursive:true});
        const details = await cdp.send("Runtime.evaluate", {
          expression: `({browser:navigator.userAgent, width:innerWidth, height:innerHeight,
            dpr:devicePixelRatio, canvases:Array.from(document.querySelectorAll("canvas"),
              c=>({width:c.width,height:c.height,cssWidth:c.clientWidth,cssHeight:c.clientHeight}))})`,
          returnByValue:true,
        });
        await writeFile(`${dir}/${suite}.json`, JSON.stringify(details.result.value,null,2));
        const shot = await cdp.send("Page.captureScreenshot",{format:"png"});
        await writeFile(`${dir}/${suite}.png`,Buffer.from(shot.data,"base64"));
      })(),
      new Promise(resolve=>{ timer=setTimeout(resolve,5000); }),
    ]);
  } catch (error) {
    console.warn("Browser diagnostics unavailable", error.message);
  } finally { clearTimeout(timer); }
}
