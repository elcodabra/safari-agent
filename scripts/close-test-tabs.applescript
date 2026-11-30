-- Closes Safari tabs opened by the test runners (practice sites, localhost test pages, tunnels).
-- Safe with no windows, empty windows and tabs without a URL (start page): those are skipped.
tell application "Safari"
  set n to 0
  repeat with w in windows
    try
      set ts to tabs of w
      repeat with i from (count of ts) to 1 by -1
        set t to item i of ts
        set u to ""
        try
          set u to URL of t
        end try
        if u is missing value then set u to ""
        if u contains "qavbox" or u contains "tutorialspoint" or u contains "qapractice" or u contains "expandtesting" or u contains "formy-project" or u contains "selenium.dev" or u contains "demoqa" or u contains "automationtesting.in" or u contains "parabank" or u contains "webdriveruniversity" or u contains "httpbin" or u contains "habr.com/ru/feedback" or u contains "mdn.github.io" or u contains "localhost:87" or u contains "trycloudflare" or u contains "agent.test" then
          close t
          set n to n + 1
        end if
      end repeat
    end try
  end repeat
  return n
end tell
