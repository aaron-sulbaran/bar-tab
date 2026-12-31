<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/opener-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/opener-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/opener-night.webp">
  <img src="media/opener-day.webp" width="100%" alt="Bar Tab. What your AI agents had, and what's left. The words are printed on a receipt that comes out of a slot, one after the other in new colors.">
</picture>
</p>

<p align="center">
<a href="#download"><picture><source media="(prefers-color-scheme: dark)" srcset="media/go-get-night.png"><img src="media/go-get-day.png" width="160" alt="Download"></picture></a>
<a href="#what-it-does"><picture><source media="(prefers-color-scheme: dark)" srcset="media/go-see-night.png"><img src="media/go-see-day.png" width="160" alt="What it does"></picture></a>
<a href="#set-it-up"><picture><source media="(prefers-color-scheme: dark)" srcset="media/go-set-night.png"><img src="media/go-set-day.png" width="160" alt="Set it up"></picture></a>
<a href="#what-it-reads"><picture><source media="(prefers-color-scheme: dark)" srcset="media/go-read-night.png"><img src="media/go-read-day.png" width="160" alt="What it reads"></picture></a>
</p>

Bar Tab sits in your Mac's menu bar and shows how much is left on each of your AI agent plans, which agents are working right now, and what the week came to. It works with Claude Code, Codex and Muse Code, and with as many accounts of each as you have.

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/hero-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/hero-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/hero-night.webp">
  <img src="media/hero-day.webp" width="560" alt="The menu bar icon is clicked and the panel drops down with a bar for each account. The mouse points at two of them, then clicks Receipts, and last week's receipt prints.">
</picture>
</p>

## Download

<p align="center">
<a href="https://github.com/aaron-sulbaran/bar-tab/releases/latest/download/Bar-Tab.dmg"><picture><source media="(prefers-color-scheme: dark)" srcset="media/go-get-night.png"><img src="media/go-get-day.png" width="240" alt="Download Bar Tab"></picture></a>
</p>

It's smaller than 1 MB and free. You need a Mac with Apple silicon and macOS 13 or newer.

1. Open the download and drag **Bar Tab** onto the Applications folder beside it.
2. Open Bar Tab from your Applications folder. The first time, your Mac says that Apple couldn't check the app, because I don't have a paid developer account with them. Press **Done**, go to **System Settings**, then **Privacy & Security**, scroll down and press **Open Anyway**. You do this once for every version you download.
3. Choose which agents go on your tab. A short walkthrough then shows you what's where.

For a newer version, quit Bar Tab, drag the new one over and choose **Replace**. Your numbers and settings stay.

<details>
<summary>I'd rather build it myself</summary>

You need Apple's command line tools, which `xcode-select --install` gets you. An app you built yourself opens without the warning.

```
git clone https://github.com/aaron-sulbaran/bar-tab
bar-tab/mac/build.sh
open "bar-tab/mac/build/Bar Tab.app"
```

</details>

<details>
<summary>Take it out again</summary>

In **Settings**, **App**, take the tick off **Open when my Mac starts** and press **Quit**. Then move the app to the Trash. What it has counted is in `~/.local/share/agent-usage`, and you can delete that folder too.

</details>

## What it does

<table>
<tr>
<th width="33%">Point at it</th>
<th width="33%">Open it</th>
<th width="33%">See who's idle</th>
</tr>
<tr>
<td><picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/point-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/point-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/point-night.webp">
  <img src="media/point-day.webp" width="100%" alt="The mouse moves over the bars, and a small box says when each one refills and if it will last.">
</picture></td>
<td><picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/open-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/open-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/open-night.webp">
  <img src="media/open-day.webp" width="100%" alt="An account is clicked. Its pace, projects, models and sessions unfold in the panel, and fold away again.">
</picture></td>
<td><picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/idle-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/idle-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/idle-night.webp">
  <img src="media/idle-day.webp" width="100%" alt="The idle count is clicked, and the sessions that are waiting unfold below the ones that are working.">
</picture></td>
</tr>
<tr>
<td valign="top">A bar is what's left of that plan's week. Point at one to see when it refills and if it will last until then.</td>
<td valign="top">Click an account and the panel is about that one: its pace, its projects, its models and its sessions.</td>
<td valign="top">A light walks round beside every agent that's working. Click the idle count to see who's waiting, and since when.</td>
</tr>
</table>

The icon in the menu bar is the same bars, only small, and one turns red when its week is nearly used up. A checkered bar has plenty left for the week but nothing for the next few hours.

Point at the graph at the bottom, and the last 60 hours turn into the last 30 days. Each day says who used how much, and a click prints its receipt.

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/days-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/days-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/days-night.webp">
  <img src="media/days-day.webp" width="460" alt="The mouse rests on the small graph of hours. It fades into 30 days with their dates, and a note says what each account wrote on the day under the mouse.">
</picture>
</p>

When you open the panel, what was used since you last looked falls out of the bars, one piece of paper for every percent.

Five short stops show you around after the setup. The **?** at the bottom brings them back whenever you like, with a guide and a few tips that use your own numbers, such as which plan to start with today.

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/tour-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/tour-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/tour-night.webp">
  <img src="media/tour-day.webp" width="360" alt="A walkthrough on the real panel. One part after the other stays dark while the rest turns pale, and a few words at the top say what it is.">
</picture>
</p>

If a session runs in the Claude app, a click on it takes you there. Bar Tab can also tell you when it's your turn, when an agent is done, or when a limit is low or has refilled. You choose which of those you hear about, and you can change the words.

## Receipts

Any day, week, month or year prints as a receipt.

<table>
<tr>
<th width="50%">Click the total</th>
<th width="50%">Make it yours</th>
</tr>
<tr>
<td valign="top"><picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/count-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/count-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/count-night.webp">
  <img src="media/count-day.webp" width="100%" alt="The total on the receipt is clicked. It goes from the exact number to 51.2 million, then to 10.2 billion read and written, and back.">
</picture></td>
<td valign="top"><picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/edit-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/edit-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/edit-night.webp">
  <img src="media/edit-day.webp" width="100%" alt="The paper turns pink, the counter behind it green, the numbers short. Then the paper turns dark and the counter coral.">
</picture></td>
</tr>
<tr>
<td valign="top">It goes from the exact number to a short one, and then to everything that was read as well. Click an agent's line for a receipt of its own.</td>
<td valign="top">Choose the paper, what's behind it, what's printed on it and the shape of the picture, and put your name at the top.</td>
</tr>
</table>

<p align="center">
<picture><source media="(prefers-color-scheme: dark)" srcset="media/receipts-night.png"><img src="media/receipts-day.png" width="100%" alt="Four receipts side by side on pink, white, blue and green paper, for last week, this year, November and today."></picture>
</p>

Then copy it, save it or post it on X. X doesn't take a picture from a link, so Bar Tab copies it and you press Command V. If you let it, it does that for you, but it never presses Post.

### How far back it goes

As far as the logs on your Mac do. The arrows step back in time. Click a month in the chart and it opens, and so does a day in it.

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/back-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/back-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/back-night.webp">
  <img src="media/back-day.webp" width="460" alt="The receipt of a whole year. The mouse points at the back arrow, which says since when it is counted. A click on November opens that month, and a click on one of its days opens that day.">
</picture>
</p>

| | How long it keeps its logs |
| --- | --- |
| **Claude Code** | [30 days](https://code.claude.com/docs/en/data-usage), then it deletes them. You can change that with `cleanupPeriodDays` in its settings |
| **Codex** | I found nothing that deletes them |
| **Muse Code** | I found nothing that deletes them |

So with Claude Code you'll probably start with about a month. From then on your history grows, because what Bar Tab has counted stays when a tool deletes its logs. Point at the back arrow to see since when it counts, or look in Settings under Accounts, where every account has its own date.

It doesn't fill up your disk either. After three days Bar Tab adds the single answers up and keeps only the sums. 400,000 answers take about 15 MB, and Settings says how much yours take.

### When a week ends

When a plan's week is over, its tab closes. That receipt says what you used and what you left on the table, beside the weeks before it. Until you've seen it, the button at the bottom of the panel says whose tab was closed.

<p align="center">
<picture><source media="(prefers-color-scheme: dark)" srcset="media/closed-night.png"><img src="media/closed-day.png" width="100%" alt="Three receipts that say Tab closed. Pro used 58% of its week and left 42% on the table, below that are its last six weeks. The one in the middle lists four plans, with 35% left on average."></picture>
</p>

Codex writes into its logs how much of a week was used, so its older weeks are there from the start. The others don't, so theirs count from the day you install Bar Tab.

### Why one week can be 51 million or 10 billion

Agents read far more than they write. "Written" counts only what an agent wrote. "All" also counts everything it read, and most of that is the same conversation, read again with every step. Both are true, so the receipt always says which one it shows.

The dollars are what the same tokens would have cost at API prices. That isn't what you paid. A plus sign means that some of the models have no public price.

### How accurate it is

I compared it with three things:

| Compared with | Result |
| --- | --- |
| The exact totals Claude Code gives at the end of a run | The same in all 121 runs, to the token and to the cent |
| The running total Codex keeps in its logs | The same in 563 of 564 sessions. In the other one, the log has a request that the running total leaves out |
| A second counter, which another AI model wrote without seeing this one | The same for Codex and Muse Code over 30 days. 0.02% apart for Claude Code over a week, because Bar Tab remembers answers whose logs are gone by now |

Claude Code makes some small calls that it doesn't write to its logs, so those are missing. So is whatever you do in a browser or on another computer. What's left of a plan isn't counted at all. It's the number the tool itself gives.

You can [run the same check](CONTRIBUTING.md#check-the-numbers) on your own logs.

## Set it up

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/setup-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/setup-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/setup-night.webp">
  <img src="media/setup-day.webp" width="460" alt="The setup screen lists the agents it found on the Mac. After a click it reads their logs, and a bar of small squares fills up.">
</picture>
</p>

Bar Tab looks for your agents by itself, and you choose which ones go on the tab and what they're called. It also finds a second account in a folder of its own, like `~/.claude-side`, and you can point it at any other folder.

An account with a name like "work" or "client" starts out as private. It has a bar, but it stays off your receipts until you say otherwise.

| | You can have | If you don't choose |
| --- | --- | --- |
| **How much it shows** | glance, regular, full, or part by part | regular |
| **Bars** | upright or lying | upright, until there are too many |
| **Paper** | white, yellow, pink, blue, green | white |
| **Ink** | black, or a color for each account | black |

In Settings a small copy of your tab stands beside the choices. Point at one and you see it there before you pick it.

Bar Tab follows your Mac's light and dark mode. Control Option T opens it from anywhere. It starts together with your Mac, unless you say no. That switch, the shortcut and pinning the tab to your desktop are in **Settings**, **App**.

## What it reads

Your numbers stay on your Mac. There's no account and no tracking, and a receipt only leaves when you copy, save or post it.

| It reads | For |
| --- | --- |
| The logs in `~/.claude/projects`, `~/.codex/sessions`, `~/.codex/archived_sessions` and `~/.local/share/muse/sessions` | When something ran, in which folder, with which model, and how many tokens it took |
| The limits Claude Code last saved in `~/.claude.json` | What's left. If there are none, it runs Claude Code's own `/usage` |
| The answers of `codex app-server` and `muse usage` | What's left on those plans |
| The small status files in `~/.claude/sessions`, the Claude app's own session files, and the list of running programs | Who's working, since when, and what the session is called |
| A public [list of model prices](https://github.com/BerriAI/litellm) | The dollars. It's downloaded once a week, and it's the only thing Bar Tab gets from the internet itself |

Your prompts and the answers are in those logs too. Bar Tab passes over them and keeps only the counts. It never opens a saved login, and it doesn't use up any of your plan to find out what's left. Claude Code, Codex and Muse Code do go online with their own login when they're asked about your limits.

Everything it has counted is in one folder, `~/.local/share/agent-usage`.

## If something looks wrong

**It asks for Apple's command line tools.** Bar Tab reads the logs with Python, which comes with those tools. Press **Get them from Apple**, wait for the installer, then press **I have them now**.

**An agent is missing.** It shows up once it has kept a log, so use it for a moment. Then open **Settings**, **Accounts**, and press **Find agents on this Mac**.

**A bar has no number.** That tool hasn't said what's left yet. Use it once and give it a few minutes.

**A bar looks old.** Point at it. If the number is older than ten minutes, it says when the tool last gave one. Claude Code only says it while you use it.

**The first week looks small.** The first time, it reads the last 30 days, as far as your tools still have the logs. From then on it remembers.

**I can't find the icon.** If your menu bar is full, macOS hides what doesn't fit. Control Option T still opens it.

**The picture didn't land in my post.** It's on your clipboard, so press Command V. If you allowed Bar Tab to do that and it stopped after an update, take it out of the list under **Privacy & Security**, **Accessibility**, and allow it again.

**It's something else.** Open an [issue](https://github.com/aaron-sulbaran/bar-tab/issues). Please look over your screenshot for project names first.

## Help build it

Bar Tab knows the tools I use. If yours is missing, [adding it takes one file](CONTRIBUTING.md#add-a-tool), and the panel shows it by itself. If a number is wrong, [tell me](https://github.com/aaron-sulbaran/bar-tab/issues/new?template=wrong-number.yml). And if you know a better way to read what's left of a plan, I'd like to see it.

The panel is one web page inside a small Mac app written in Swift, and a Python script counts the tokens. Apart from Apple's command line tools it needs nothing else. The two typefaces were drawn for it, dot by dot, by a script.

## Credits

Made by [Aaron Sulbaran](https://github.com/aaron-sulbaran) with Claude and Muse Code, and Codex wrote the second counter. How the logs are read follows [T3 Code](https://github.com/pingdotgg/t3code) and [CodexBar](https://github.com/steipete/CodexBar). CodexBar knows many more tools than this one, so look there if yours is missing here. If you'd like your receipts on real paper, [claude-receipts](https://github.com/chrishutchinson/claude-receipts) prints them on a receipt printer.

It's under the [MIT license](LICENSE). This is an unofficial project, and the companies behind these agents didn't make it and don't endorse it. All accounts and numbers in the pictures are made up.

<p align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="media/closing-night-still.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="media/closing-day-still.png">
  <source media="(prefers-color-scheme: dark)" srcset="media/closing-night.webp">
  <img src="media/closing-day.webp" width="100%" alt="Thank you, come again.">
</picture>
</p>
