# Alpha external validation

The DQA detection rules were held fixed throughout these runs. The published release points to the tested engine. Both projects were checked at 375 × 812 and 1024 × 900. The installations were made before timing, so these timings measure from starting DQA to its first report.

| Project and revision | Screen coverage and first report | Detection and repair evidence |
| --- | --- | --- |
| [SHOP.CO](https://github.com/mohammadoftadeh/next-ecommerce-shopco/tree/f360acb62dbccdeb421d0c261652deedc74829fd) | Storefront and cart. Initial report took 117 seconds and recorded two cart navigation timeouts. The separate cart run took 99 seconds with a 90-second navigation allowance and both viewports measured. | The scanner reported 17 storefront candidates on the partial first pass and five cart candidates on the retry. The storefront run located candidate source files for all 17, including the newsletter component for placeholder contrast. These are scanner observations. Cart transaction behavior was outside this run. |
| [Figma SDS](https://github.com/figma/sds/tree/05525f75192a3aa5d5690c5e41277ebd19d2efe1) | Button and Fieldset Storybook stories. First report took 28 seconds. | The unmodified run reported four candidates. In a disposable copy we then inserted one 640px button width. DQA found the mobile overflow and traced it to the Button stylesheet. Local Qwen3.5 4B proposed replacing the fixed width with `auto`. Two scanner findings disappeared with zero observed regressions on the targeted story. A separate build of the patched copy matched the unmodified Storybook button text, width, foreground, background and radius across both stories and three additional widths (6/6 comparisons). |

SDS provides official Figma component references via Code Connect. This session lacked access to read the official design file through the Figma MCP connector. The independent SDS check used the unmodified Storybook build as the reference. It establishes implementation recovery, with no direct Figma parity measurement.

The accompanying 60-second video uses screenshots from the separate Fieldwork end-to-end demonstration. The external repositories were used only as local test subjects. The MCP smoke check initialized a stdio session, listed eight tools and successfully called the project-registry tool.
