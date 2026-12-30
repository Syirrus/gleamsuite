# What two dice add up to
import numpy as np
import matplotlib.pyplot as plt

THROWS = 10_000
DICE = 2

rng = np.random.default_rng()
sums = rng.integers(1, 7, size=(THROWS, DICE)).sum(axis=1)
values, counts = np.unique(sums, return_counts=True)
share = counts / THROWS * 100
top = values[share.argmax()]

fig, ax = plt.subplots(figsize=(7, 4.4))
bars = ax.bar(values, share, width=0.82, color=["#d9822b" if v == top else "#8fb8ae" for v in values])
ax.bar_label(bars, fmt="%.0f%%", padding=3)
ax.set_xticks(values)
ax.set_yticks([])
ax.set_title(f"{top} comes up most often", loc="left", weight="bold", pad=14)
ax.spines[["top", "right", "left"]].set_visible(False)
plt.show()

print(f"{THROWS:,} throws of {DICE} dice")
print(f"Average: {sums.mean():.2f}")
print(f"Most often: {top}, in {share.max():.1f}% of the throws")
