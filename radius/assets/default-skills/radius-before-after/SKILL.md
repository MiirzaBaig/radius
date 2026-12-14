---
name: radius-before-after
description: Use before fixing a visible bug or changing a web page open in Radius, including localhost. Use for clipping, overflow, responsive layout, spacing, styling, and other visible UI changes even when the user does not ask for screenshots. Capture the affected area before the first edit and again after verifying the fix. Skip nonvisual changes.
---

# Show a UI change before and after

Capture the same part of the page twice. The pair opens on the finished result in chat. Users can switch views, press and hold to compare, or see both shots together.

## 1. Before editing

1. Find the tab showing the page you will change (Browser Context, or `browser_tabs`). It must be the user's running app, usually a `localhost` URL. If no tab shows it, skip this skill and say so in one line.
2. Scroll the target into view and measure the part of the page that will change, in viewport CSS pixels. Measure the whole component or section, not only the one element, so the change and anything it pushes around stay inside the shot:

   ```js
   await tab.playwright.evaluate(() => document.querySelector('.cart')?.scrollIntoView({ block: 'center' }))
   const rect = await tab.playwright.evaluate(() => {
     const r = document.querySelector('.cart').getBoundingClientRect()
     const pad = 16
     return { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2 }
   })
   globalThis.compareRect = rect
   ```

3. Save the before shot into the workspace:

   ```js
   await tab.screenshot({ path: '.radius/compare/cart-before.png', crop: globalThis.compareRect })
   ```

## 2. Edit, then capture after

1. Make the change. Wait for the dev server to reload the tab, or reload it with `tab.reload()`, then wait for the target to render.
2. Do not resize the window or change zoom between the two shots. Scroll the target back to the same place and reuse `globalThis.compareRect`. If the section grew, measure again and take the after shot with the larger rectangle; Radius shows different sizes at the same scale.

   ```js
   await tab.screenshot({ path: '.radius/compare/cart-after.png', crop: globalThis.compareRect })
   ```

3. Look at both shots before replying. If the after shot does not show the fix, keep working instead of sending the pair.

## 3. Reply with the pair

Write one short sentence about the change, a blank line, then the two images alone in their own paragraph. Alt text must start with `before` and `after`, and say what is visible:

```md
the checkout button now fits on small screens.

![before: checkout button clipped at 375px](.radius/compare/cart-before.png)
![after: checkout button fits at 375px](.radius/compare/cart-after.png)
```

- Use workspace-relative paths, and use a new file name for each change so earlier pairs in the chat keep their images.
- Put nothing else in that paragraph, or the images show separately.
- One pair per visible change, at most three in a reply.

## Rules

- Files in `.radius/compare/` are for review only. Do not stage or commit them.
- Crop to the component. Leave out signed-in details, personal data, tokens and anything else private that happens to be on the page.
- Skip the comparison for changes with nothing to see (logic, tests, refactors with identical output).
