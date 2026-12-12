---
title: Two hidden modes: what a noisy classification challenge taught me
date: 2026-12-12
tags: machine learning, classification, mixture models, model evaluation
description: How reading a shallow decision tree revealed a hidden two-mode structure in a quality-control dataset, why bigger models stopped helping after that, and why first place came down to three test rows.
math: true
---

My Machine Learning course at Padova ran a small classroom challenge, and I want to walk you
through how I approached it. My entry finished **first** on the final leaderboard, but that isn't
really the story: the margin was tiny, and the lesson surprised me more than the result.
**The improvement came from looking at the data, not from bigger models.**

The task: a factory measures 12 sensor readings for each manufactured component, and you have
to predict whether the component **passes** ($+1$) or **fails** ($-1$) its quality check.
There are 3,000 labelled training rows and 2,000 test rows whose labels the instructor keeps hidden.
The metric is plain accuracy, and each of us could submit up to three prediction files, with
only the best one counting.

## First, is there anything to clean?

Before reaching for a model I always ask what the data actually needs. Here the answer was:
almost nothing.

- No missing values, no duplicate rows, no constant columns.
- Every feature is already roughly standardised (mean $\approx 0$, standard deviation $\approx 1$) and symmetric.
- Only a handful of values sit more than 3.5 standard deviations out, so no clipping is needed.
- The classes are balanced (1,501 pass vs 1,499 fail), so **random guessing gets 50%**.

I tried a Yeo-Johnson power transform and a robust scaler anyway. Both moved
cross-validated accuracy by about 0.05 percentage points, which is noise.

Two things did stand out. First, `ambient_humidity` and `supply_voltage` carry essentially zero
mutual information with the label. They look like decoy features, and dropping them gave an
RBF-SVM a full extra point. Second, `feed_rate` has a kurtosis of about $-1.1$. That is far
flatter than a Gaussian, which usually means the distribution has **two peaks**.

## Baselines hit a wall

Standard models landed between 71% and 75%: about 71.5% for plain logistic regression, 73% for
an RBF-SVM, and 74–75% for a random forest. The forest beating the linear model told me there
were **non-linear effects** to find. It didn't tell me what they were.

So I did something old-fashioned: I fitted a depth-3 decision tree and *read its splits*.

After a first split on `vibration_rms`, the tree split on `feed_rate`. Then, only on the
high-feed side, it split on `pressing_pressure` **twice**: low pressure failed, and so did very
high pressure. A variable that matters in one regime only, and there as a *window* rather than a
trend, is exactly the kind of thing a linear model averages away.

![The two operating modes and the pressure window](/assets/img/ml-challenge-two-modes.png)

The figure confirms it. `feed_rate` really is bimodal, and `motor_current` and `cycle_time` shift
together with it: high feed comes with higher current and a shorter cycle. Split the data at the
valley and the picture changes:

- In the **low-feed mode**, pressure barely matters: the pass rate stays between 0.5 and 0.6 across its whole range.
- In the **high-feed mode**, pass probability rises from 0.07 to about 0.6 and falls back to 0.2. That is an inverted U.
- The two modes even have different base rates: 58% of low-feed components pass, against 41% of high-feed ones.

The machine runs in **two operating modes, with different rules in each**. That is the whole
story of the dataset, and none of the baselines could see it.

## Turning the insight into features

A hard split at `feed_rate = 0` would be crude: about 18% of the components sit in the overlap,
where the mode is genuinely uncertain. So I let a two-component **Gaussian mixture** on
$z = (\text{feed rate}, \text{motor current}, \text{cycle time})$ estimate the mode softly:

$$ p(x) \;=\; P(\text{high-feed mode} \mid z) \;=\; \frac{\pi_2\, \mathcal{N}(z;\, \mu_2, \Sigma_2)}{\pi_1\, \mathcal{N}(z;\, \mu_1, \Sigma_1) + \pi_2\, \mathcal{N}(z;\, \mu_2, \Sigma_2)}. $$

Then I let *every* effect depend on that posterior. Take all the squares and pairwise products of
the ten useful features, $\phi(x) = \{x_j,\; x_j^2,\; x_j x_k\}$ (about 65 terms), and fit

$$ \log \frac{P(\text{pass} \mid x)}{P(\text{fail} \mid x)} \;=\; \beta_0 + \gamma\, p(x) + \sum_m \big(\beta_m + \delta_m\, p(x)\big)\, \phi_m(x). $$

That is about 130 coefficients for 3,000 noisy rows, which is far too many to estimate freely.
So I put an **$\ell_1$ penalty** on them, which drives most of them to exactly zero and keeps the
model honest. It's still a logistic regression: it just lives on features that already encode the
geometry of the problem.

The few coefficients it kept read like a description of the factory:

- **High-feed mode:** the largest term is a negative $\text{pressure}^2$. That is the window.
- **Both modes:** more vibration means more failures, which is the strongest single effect.
- **High-feed only:** surface roughness hurts.
- **Low-feed only:** spindle temperature matters, and so does its *interaction* with vibration. Hot and shaky is worse than either alone.

This one model went from the baselines' 71–75% to about **75.5–76%**, depending on the split.

## Keeping myself honest

With a few hundred decisions between me and a number, it's very easy to fool yourself. My rules:

- **Everything fitted lives inside a scikit-learn pipeline:** the Gaussian mixture, the scaler, the polynomial expansion and the model. In cross-validation, each fold refits all of it on its own training part only.
- **The test set is used once,** for the final prediction, and never to fit anything, not even the unsupervised mixture. Fitting it on train and test together would be legal in a narrow sense, but it blurs exactly the line I wanted to keep sharp.
- **Hyperparameters are chosen by an inner CV and scored by an outer one** (nested cross-validation), so the reported accuracy isn't the same number I optimised.
- **The id column is never used.** I checked: on its own it predicts at chance.

Here is the core of the mode transformer. It's short, and it's the part that mattered:

```python
class ModePolyFeatures(BaseEstimator, TransformerMixin):
    def fit(self, X, y=None):
        self.gmm_ = GaussianMixture(2, n_init=5, random_state=0).fit(X[MODE_COLS])
        self.hi_ = int(np.argmax(self.gmm_.means_[:, 0]))   # the high-feed component
        self.poly_ = PolynomialFeatures(2, include_bias=False).fit(X[KEEP])
        return self

    def transform(self, X):
        p = self.gmm_.predict_proba(X[MODE_COLS])[:, self.hi_]
        P = self.poly_.transform(X[KEEP])
        return np.c_[p, P, P * p[:, None]]      # every effect, per mode
```

## Then I threw everything at it

Once the structure was in, I tried to squeeze out more. Here is the honest result:

- **LightGBM** on the mode features: about 75.0%.
- **A soft-voting ensemble** of the sparse logistic regression and LightGBM: about 75.7%.
- **A stacking ensemble of ten models,** with a logistic meta-learner trained on out-of-fold predictions: about 75.9%. The ten were sparse and plain logistic regressions, three LightGBMs, an SVM, a small MLP, and a Bayes classifier with one Gaussian mixture per class.
- **A PyTorch MLP** with every trick I know (BatchNorm, dropout, AdamW, one-cycle schedule, label smoothing, input noise, early stopping, a five-seed ensemble): about 74–75%, *worse* than the logistic regression.
- **Naive Bayes, QDA and per-mode splines:** no better. Neither were denoised feature pairs or a bigger network.

![Cross-validated accuracy of every approach](/assets/img/ml-challenge-accuracy-ladder.png)

Look at where the jump is. The whole climb from the baselines to about 76% comes from *modelling
the two modes*. Everything after that sits within a few tenths of a point, which is smaller than
the roughly $\pm 1.4$ points that accuracy wobbles from one CV fold to the next.

## Why the fancy models stopped helping

For a binary problem, no classifier can beat the **Bayes accuracy**

$$ \text{acc}^\star \;=\; \mathbb{E}_X\big[\max\big(\eta(X),\, 1 - \eta(X)\big)\big], \qquad \eta(x) = P(\text{pass} \mid X = x). $$

If $\eta(x)$ sits near $\tfrac12$ for many components, then even a perfect model is
flipping coins on them. Three things suggest that's what's happening here:

- **Every model family plateaus in the same place:** linear models, trees, kernels, Bayes classifiers and neural networks.
- **The learning curve is flattening:** the sparse model goes from 73.1% with 480 training rows to 76.0% with 2,400, and the gains shrink as the data grows.
- **About 40% of the components get a predicted pass probability between 0.3 and 0.7,** and those probabilities are well calibrated.

I want to be careful about that last point. A calibrated model only proves it's honest about
*its own* uncertainty; it doesn't prove that no better model exists. A model that always says
"50%" is perfectly calibrated too. So my claim is an estimate, not a theorem: the ceiling for this
data is **probably somewhere around 76–80%, nowhere near 90%**.

The noise matters for the leaderboard too. With 2,000 test rows, the standard error of an
accuracy around 75% is

$$ \sqrt{\frac{0.75 \cdot 0.25}{2000}} \;\approx\; 0.97 \text{ percentage points}, $$

so two models that differ by a few tenths of a point in CV are indistinguishable on the test set.

## Choosing three submissions

Since only my best file counted, the three files were three *diverse* tickets, not three copies
of one idea:

1. The sparse logistic regression + LightGBM ensemble, my most stable model.
2. The sparse logistic regression on its own: nearly as good, and the one I can actually explain.
3. The ten-model stack, as a last attempt at a few extra correct answers.

## How it went

The hidden labels were released after the deadline. My best file scored **77.30%** on the 2,000
test components, which put it **first** on the class leaderboard.

Two things about that number are worth saying out loud.

- **It is higher than my cross-validated estimates of about 75.5–76%.** Part of that is expected: the final models were trained on all 3,000 rows instead of the 2,400 in each CV fold, and the learning curve was still rising. The rest is ordinary luck: with a standard error of about one point, landing 1–1.5 points above the CV estimate is nothing unusual. It also falls inside the 76–80% range I estimated for the ceiling.
- **The margin was tiny.** The next three entries scored 77.15%, 77.10% and 77.05%. On 2,000 rows, 77.30% against 77.15% is 1,546 against 1,543 correct answers: **three components**.

Three components is far inside the noise I computed above. So I read the top of the leaderboard
as a near-tie among several strong entries, with the order decided by which 2,000 rows happened
to land in the test set. I'm happy with first place, but the more useful lesson is that the noise
analysis had already told me, before the labels came out, that the race would be this close.

## What I'm taking away

- **Read your simple models.** A depth-3 tree told me more than any amount of hyperparameter tuning.
- **Feature engineering encodes structure; model capacity only searches for it.** With 3,000 noisy rows, a model that already has the right structure beats a flexible one that has to discover it.
- **Mixture models are an underrated feature extractor.** A soft posterior $p(x)$ multiplied into your features turns a single linear model into a mode-aware one.
- **Know when you've hit the noise floor.** Past that point, extra cleverness is fitting noise, and the honest thing is to say so.

It's a small dataset and a small competition, but it's the clearest example I've seen of a
geometric idea — a mixture of two regimes — doing what no amount of brute force could.
