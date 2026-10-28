import Foundation

struct DashboardTask: Identifiable, Hashable {
    let pageID: String
    let blockIndex: Int
    let itemPath: [Int]
    let pageTitle: String
    let title: String
    let done: Bool

    var id: String { "\(pageID):\(blockIndex):\(itemPath.map(String.init).joined(separator: "."))" }
}

/// Чек-листы уже хранятся внутри Editor.js — виджет собирает их без отдельной базы задач.
@MainActor
enum DashboardTaskStore {
    static func tasks(library: Library) -> [DashboardTask] {
        let all = library.recent.flatMap { page -> [DashboardTask] in
            let blocks = Blocks.blocks(library.content(of: page.id))
            return blocks.enumerated().flatMap { blockIndex, block -> [DashboardTask] in
                guard block["type"] as? String == "list",
                      let data = block["data"] as? [String: Any],
                      data["style"] as? String == "checklist",
                      let items = data["items"] as? [Any] else { return [] }
                return collect(items: items, path: [], page: page, blockIndex: blockIndex)
            }
        }
        return all.sorted { $0.done != $1.done ? !$0.done : false }
    }

    static func setDone(_ done: Bool, task: DashboardTask, library: Library) {
        var blocks = Blocks.blocks(library.content(of: task.pageID))
        guard blocks.indices.contains(task.blockIndex),
              var data = blocks[task.blockIndex]["data"] as? [String: Any],
              var items = data["items"] as? [Any],
              update(items: &items, path: ArraySlice(task.itemPath), done: done) else { return }
        data["items"] = items
        blocks[task.blockIndex]["data"] = data
        library.saveContent(task.pageID, Blocks.json(blocks))
    }

    private static func collect(items: [Any], path: [Int], page: PageInfo, blockIndex: Int) -> [DashboardTask] {
        items.enumerated().flatMap { index, raw -> [DashboardTask] in
            let item = raw as? [String: Any] ?? [:]
            let path = path + [index]
            let rawTitle = item["content"] as? String ?? (raw as? String ?? "")
            let title = Blocks.plain(Blocks.json([["type": "paragraph", "data": ["text": rawTitle]]]))
            let done = (item["meta"] as? [String: Any])?["checked"] as? Bool ?? false
            let current = DashboardTask(pageID: page.id, blockIndex: blockIndex, itemPath: path,
                                        pageTitle: page.displayTitle, title: title, done: done)
            let children = item["items"] as? [Any] ?? []
            return [current] + collect(items: children, path: path, page: page, blockIndex: blockIndex)
        }
    }

    private static func update(items: inout [Any], path: ArraySlice<Int>, done: Bool) -> Bool {
        guard let index = path.first, items.indices.contains(index) else { return false }
        var item = items[index] as? [String: Any] ?? ["content": items[index]]
        if path.count == 1 {
            var meta = item["meta"] as? [String: Any] ?? [:]
            meta["checked"] = done
            item["meta"] = meta
            items[index] = item
            return true
        }
        var children = item["items"] as? [Any] ?? []
        guard update(items: &children, path: path.dropFirst(), done: done) else { return false }
        item["items"] = children
        items[index] = item
        return true
    }
}
