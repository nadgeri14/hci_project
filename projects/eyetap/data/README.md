# EyeTAP: evidence data

These files hold the results reported in one published paper. An AI verifier checks rewritten paragraphs against them.
**All values are summary statistics as printed in the paper.** No raw or per-participant data is available, and none was reconstructed.

## Source

Mohsen Parisay, Charalambos Poullis, and Marta Kersten. 2020. *EyeTAP: A Novel Technique using Voice Inputs to Address the Midas Touch Problem for Gaze-based Interactions.* arXiv:2002.08455v2 [cs.HC], 22 Mar 2020. https://arxiv.org/abs/2002.08455

The paper is distributed on arXiv under the Creative Commons Attribution 4.0 International license (CC BY 4.0, http://creativecommons.org/licenses/by/4.0/). It is used here under that license, with attribution. The values and short paraphrases below are extracted from it.

## Files

All files are RFC-4180 CSV, UTF-8, with a header row and CRLF line endings. Fields that contain commas are quoted. An empty cell means the paper does not report that value.

| File | Columns | Contents |
|---|---|---|
| `study.csv` | `id,topic,fact,source` | Study-design facts, one per row, worded close to the paper: participants, procedure, apparatus, sound detection, the dwell-time threshold, stimuli, difficulty levels, trial counts and analyses. |
| `performance.csv` | `id,experiment,measure,method,mean,se,sd,unit,source` | Per-method means and SEs: completion time, path cost, distance to target, movement time, throughput and error rate. The paper reports M and SE, never SD, for these measures. |
| `tests.csv` | `id,experiment,measure,test,statistic,p,result,source` | Omnibus repeated-measures ANOVAs (F, df, p) as printed. |
| `posthoc.csv` | `id,experiment,measure,method_a,method_b,significant,p,source` | Only the pairwise (Bonferroni) results the paper states, including the explicit "no statistical difference" statements (`significant` = `no`). `p` is filled only when the paper gives one for that pair. |
| `questionnaire.csv` | `id,instrument,item,method,value,unit,source` | The post-test EyeTAP rating, the multiple-choice preference counts and shares, and the NASA-TLX results. NASA-TLX statements without numbers have an empty `value` and the finding in `item`. |

Conventions:
- **Methods**: `Mouse`, `Dwell-time`, `EyeTAP`, `Voice recognition` (eye tracking with voice recognition).
- **Experiments**: `Matrix-based test` and `Dart-based test` (User Study 1); `Ribbon-shaped Fitts' test` and `Circle-shaped Fitts' test` (User Study 2).
- **Numbers** are copied exactly as printed, keeping their precision (e.g. `8017.955`, `11154.830`, `0.005`). Units are as printed: error rates are printed as "errors" (e.g. "M = 0.01 errors").
- **`source`** gives the section number and title as printed (e.g. `Section 5.3.1, Movement time`). For a value that exists only as a number printed on a bar, it gives `Figure N (value label printed on bar)`. Nothing was estimated from bar heights or error bars.
- **pdftotext order**: on page 9 the extracted plain text interleaves the two columns. The actual headings are **6.2 Dwell-Time processing** and **6.3 EyeTAP**, checked on the rendered page.

## Rows taken from printed figure labels (not from the text)

The paper prints value labels on its bars. These rows transcribe those printed labels. The labels are rounded as printed, and the paper gives no SE for any of them.
- `performance.csv` PF10: Mouse distance to target in the dart test = `7` px. The bar label in Figure 8 is an integer; the text says only that the mouse had "the lowest distance to target".
- `performance.csv` PF34 to PF41: circle-shaped throughput split into univariate (SDx) and bivariate (SDx,y), from Figure 13.
- `questionnaire.csv` QN03 to QN06: number of participants (of 33) who selected each method in the multiple-choice question, from Figure 15 (24 / 17 / 12 / 3).
- `questionnaire.csv` QN16 to QN43: NASA-TLX subscale and overall workload per method, from Figure 16. **These are integer labels** (e.g. Mouse and Dwell-time both show `3` overall), so they cannot support fine comparisons. The paper reports no exact NASA-TLX means, no SE values and no statistical tests on NASA-TLX.

## Results shown only in figures (no number in the text or a table)

- **Error locations in the matrix-based test** at difficulty level 5 (dwell-time, voice recognition and EyeTAP panels): shown only in Figure 7. The paper reports no error counts or rates for the matrix test. The text says only that EyeTAP had the highest number of errors, and that the right and bottom regions of the screen were more error-prone.
- **Mouse distance to target, dart-based test**: shown only in Figure 8, as the bar label `7` (see above). The SE is shown only as an error bar.
- **Circle-shaped throughput, univariate vs. bivariate**: shown only in Figure 13 (labels transcribed). The SEs are shown only as error bars.
- **Multiple-choice preference counts**: shown only in Figure 15 (labels transcribed). The text gives only 36.4% (EyeTAP) and 9.1% (voice recognition), which equal 12/33 and 3/33.
- **NASA-TLX subscale and overall scores**: shown only in Figure 16 (integer labels transcribed). The SEs are shown only as error bars.
- **Error bars (SE) in Figures 5, 6 and 8 to 14**: the text gives the SEs for every value it reports, except the mouse distance in Figure 8 and the univariate and bivariate throughputs in Figure 13. Those exist only as error bars and were not estimated.

## Figure labels that disagree with the text

The CSVs use the text values. The figures print slightly different labels for the same means:

| Figure | Measure, method | Text | Bar label |
|---|---|---|---|
| Figure 6 | Path cost, EyeTAP | 84.80 | 84.81 |
| Figure 6 | Path cost, Voice recognition | 82.03 | 82.04 |
| Figure 10 | Ribbon throughput, Voice recognition | 1.15 | 1.16 |
| Figure 11 | Ribbon error rate, EyeTAP | 0.18 | 0.19 |
| Figure 11 | Ribbon error rate, Voice recognition | 0.10 | 0.11 |
| Figure 14 | Circle error rate, Mouse | 0.02 | 0.03 |

All six differ by 0.01 in the same direction. This fits the text truncating where the figures round, but the paper does not say so. The other figure labels match the text when rounded: Figure 5 (8, 11, 20, 27 s), Figure 9 (0.68, 0.60, 1.79, 2.01 s) and Figure 12 (0.73, 0.64, 1.58, 2.12 s).

## Ambiguities and interpretation choices

1. **Reading "a significant difference between A, B, C and D. However, no difference between X and Y"** (Sections 5.4.1, 5.4.2 and 5.4.3). This was coded as all pairs significant except X–Y. Section 5.1.2's "no significant difference between dwell-time, EyeTAP and voice recognition" was coded as all three pairs non-significant.
2. **Not coded as significant, because the paper does not say "significant"**:
   - Ribbon throughput: "The mouse … achieved higher throughput than the eye tracking methods" (5.3.2). Only dwell-time vs. the other eye-tracking methods is stated as significant.
   - Ribbon error rate: "dwell-time … reached a higher error rate than EyeTAP … and voice recognition" (5.3.3). The Abstract and Section 7 likewise say only that EyeTAP had a "lower error rate than the dwell-time method in a ribbon-shaped experiment".
   - Dart test: no pairwise tests are reported. The paper gives only the omnibus ANOVA and "the mouse interaction has the lowest distance to target".
3. **Path cost, eye-tracking methods vs. mouse**: the text states only dwell-time vs. mouse (p < .05). The EyeTAP–mouse and voice–mouse rows come from the Figure 6 caption, "All eye tracking techniques have shorter path lengths than mouse interaction … (p < .05)". Section 5.1.2 also says that dwell-time "produced the shortest path among all other interaction techniques", yet it reports no difference among the three eye-tracking methods.
4. **Matrix completion time p-values**: the text gives p < .05 for the differences among the eye-tracking methods. The Figure 5 caption says "significantly different for all techniques (p < .001)". The mouse pairs have no p in the text, so their `p` is empty.
5. **F(12,384) in the matrix test**: with 4 methods, 5 levels and 33 participants, df (12, 384) match the method × difficulty interaction term, not a method main effect (which would be df 3, 96). The paper nevertheless calls it the "effect of interaction method". The values are recorded as printed.
6. **"Highest mean pixel accuracy"** (5.2): EyeTAP's 45.11 px is the *largest distance to target*, that is, the *lowest* accuracy. The paper's wording is literally "highest mean pixel accuracy". Section 6.3 says that EyeTAP "showed relatively lower accuracy … than voice recognition".
7. **Dwell-time workload**: Section 5.6 says "lowest workload among other eye tracking techniques", while Section 6.2 says it "reached the lowest amount of cognitive workload" without that qualifier. Both are recorded (QN11, QN14).
8. **9.1% for voice recognition**: Section 6.1 calls it the subjects' "rating" ("very low (9.1%)"). Section 6.3 calls it the share choosing the method ("popular choice of interaction"). It equals 3/33 from the multiple-choice question in Figure 15. Both statements are recorded (QN08, QN09).
9. **Study labels**: the dart-based test is "User Study 1" in the Section 4.2 heading but "User Study 2" in the Section 5.2 heading. Section 4 says "All subjects partook in both experiments" although there are four experiments.
10. **Dart-based test methods**: Section 4.2 describes the eye tracker for pointing with selection by dwell-time, voice or EyeTAP, but the results (Section 5.2, Figure 8) also include the mouse.
11. **Circle-shaped throughput (5.4.2)**: the text does not say whether its values pool the univariate and bivariate variations. They match, within 0.01, the mean of the two Figure 13 labels for each method (e.g. Mouse (4.72 + 3.61) / 2 = 4.165, text 4.16; Dwell-time (3.91 + 2.51) / 2 = 3.21, text 3.20).
12. **70 dB noise tolerance**: this is stated as a property of the prototype (Abstract, Section 3.2, Figure 1 caption). The reported studies used 50 dB ambient noise, and the paper reports no test at 70 dB.
13. **Completion-time unit**: the completion time is the "average completion time per method for 8 targets per level (40 targets / 5 levels)". It is printed in ms, while the Figure 5 axis is in seconds.
14. **Figure 7 axes**: they run to 1936 × 1053 pixels, while Section 4.1.1 gives a screen resolution of 1920 × 1080.

## Not reported anywhere in the paper

- Results per difficulty level (matrix test) or per distance and width (Fitts' tests). Only per-method means are given.
- Error counts or rates for the matrix test.
- Pre-test questionnaire results.
- Mean participant age (only the range 22–35 and SD = 2.96).
- The number of trials per condition in the FittsStudy tests.
- Effect sizes.
- Any SD other than the EyeTAP rating's (3.64, SD = 0.99).
