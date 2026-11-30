import Foundation

/// Busy time from the calendars the user checked in Hopla → Settings → Calendars.
/// Written by the app (which has EventKit access), read by the Safari extension to show
/// "fits / overlaps" on the review card. Only start/end times are stored: no titles, no calendars.
struct BusyInterval: Codable, Hashable {
    var start: Double   // seconds since 1970
    var end: Double
}

enum BusyCache {
    struct File: Codable {
        var updated: Double          // seconds since 1970
        var from: Double
        var to: Double
        var intervals: [BusyInterval]
    }

    static var url: URL { AppGroup.file("busy.json") }
    /// Older than this, the extension says nothing rather than show a stale answer.
    static let maxAge: TimeInterval = 48 * 3600

    static func save(_ intervals: [BusyInterval], from: Date, to: Date, now: Date = .now) {
        let f = File(updated: now.timeIntervalSince1970, from: from.timeIntervalSince1970, to: to.timeIntervalSince1970,
                     intervals: intervals.sorted { $0.start < $1.start })
        if let d = try? JSONEncoder().encode(f) { try? d.write(to: url, options: .atomic) }
    }

    static func clear() { try? FileManager.default.removeItem(at: url) }

    static func load() -> File? {
        guard let d = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(File.self, from: d)
    }

    struct Check {
        var known: Bool                 // cache is fresh and covers the time
        var overlaps: [BusyInterval]
        var day: [BusyInterval]         // busy blocks between 07:00 and 23:00 that day, for the mini timeline
    }

    static func check(start: Date, end: Date, now: Date = .now) -> Check {
        guard let f = load(), now.timeIntervalSince1970 - f.updated < maxAge,
              start.timeIntervalSince1970 >= f.from, end.timeIntervalSince1970 <= f.to else {
            return Check(known: false, overlaps: [], day: [])
        }
        let s = start.timeIntervalSince1970, e = end.timeIntervalSince1970
        let cal = Calendar.current
        let d0 = cal.date(bySettingHour: 7, minute: 0, second: 0, of: start)?.timeIntervalSince1970 ?? s
        let d1 = cal.date(bySettingHour: 23, minute: 0, second: 0, of: start)?.timeIntervalSince1970 ?? e
        return Check(known: true,
                     overlaps: f.intervals.filter { $0.start < e && $0.end > s },
                     day: f.intervals.filter { $0.start < d1 && $0.end > d0 })
    }
}
