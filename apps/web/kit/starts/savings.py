# What 200 a month becomes in 20 years
import matplotlib.pyplot as plt

MONTHLY = 200
RATE = 0.05      # interest a year
YEARS = 20

worth, paid = [0], [0]
for month in range(YEARS * 12):
    worth.append(worth[-1] * (1 + RATE / 12) + MONTHLY)
    paid.append(paid[-1] + MONTHLY)

years = [m / 12 for m in range(len(worth))]
fig, ax = plt.subplots(figsize=(7, 4.4))
ax.plot(years, worth, color="#1f7a68", linewidth=2.5)
ax.plot(years, paid, color="#d9822b", linewidth=2.5)
ax.fill_between(years, paid, worth, color="#1f7a68", alpha=0.10)
ax.text(20.3, worth[-1], "Worth", va="center", weight="bold")
ax.text(20.3, paid[-1], "Paid in", va="center", weight="bold")
ax.set_xlim(0, 23)
ax.set_ylim(0)
ax.set_xlabel("Years")
ax.yaxis.set_major_formatter("{x:,.0f}")
ax.grid(axis="y", alpha=0.25)
ax.spines[["top", "right", "left"]].set_visible(False)
plt.show()

print(f"Paid in:  {paid[-1]:>9,.0f}")
print(f"Worth:    {worth[-1]:>9,.0f}")
print(f"Interest: {worth[-1] - paid[-1]:>9,.0f}")
