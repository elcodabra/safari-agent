import Foundation
// stdin/stdout bridge: one JSON request per line -> AgentModel.decide -> one JSON line.
@main struct Bridge {
    static func main() async {
        while let line = readLine() {
            guard let d = line.data(using: .utf8),
                  let req = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { continue }
            var out: [String: Any]
            do { out = ["ok": true, "result": (req["type"] as? String) == "plan" ? try await AgentModel.plan(req["goal"] as? String ?? "") : try await AgentModel.decide(req)] }
            catch { out = ["ok": false, "error": String(describing: error)] }
            let data = try! JSONSerialization.data(withJSONObject: out)
            print(String(data: data, encoding: .utf8)!); fflush(stdout)
        }
    }
}
