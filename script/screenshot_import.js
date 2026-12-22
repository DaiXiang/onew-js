const NODE_TYPE = {
    NAME: 1,
    AMOUNT: 2
};

const ASSET_SOURCE = {
    FUND: 1,
    STOCK: 2,
    CRYPTO: 3
};

/**
 * 新版截图适配规则表（后续新适配按此结构追加，按 fund / stock / crypto 分类组织）
 * 每条规则包含:
 * - id: 唯一标识
 * - category: "fund" | "stock" | "crypto"
 * - source: ASSET_SOURCE.*
 * - match(allText, nodeList): 判断是否命中该平台布局
 * - parse(nodeList, allText, source): 标记并返回 nodeList
 */
const SCREENSHOT_RULES = [
    // ==================== Fund (基金) ====================
    {
        id: "jd_finance_fund",
        category: "fund",
        source: ASSET_SOURCE.FUND,
        match: function(allText, nodeList) {
            return /基金名称/.test(allText) && /金额\s*[\/／]\s*今日收益/.test(allText);
        },
        parse: function(nodeList, allText, source) {
            return parseHeaderBoundColumns(nodeList, {
                nameHeaderPattern: /基金名称/,
                amountHeaderPattern: /金额\s*[\/／]\s*今日收益/,
                rightHeaderPattern: /持仓收益|持有收益|收益率|盈亏/,
                amountStatusPattern: /更新/,
                source: source,
                allowMultiLineName: true
            });
        }
    }

    // ==================== Stock (股票) ====================

    // ==================== Crypto (加密货币) ====================
];

function matchScreenshotRule(allText, nodeList) {
    return SCREENSHOT_RULES.find(function(rule) {
        return rule.match(allText, nodeList);
    });
}

function handleTextNode() {
    var nodeList = $argument.get("node");
    let allText = $argument.get("allText");
    
    const matchedRule = matchScreenshotRule(allText, nodeList);
    if (matchedRule != undefined) {
        nodeList = matchedRule.parse(nodeList, allText, matchedRule.source);
        for (const item of nodeList) {
            if (item.type == NODE_TYPE.NAME) {
                item.text = normalizeRuleName(item.text);
            }
        }
    } else {
        nodeList = handleLegacyTextNode(nodeList, allText);
    }
    
    for (const item of nodeList) {
        if (item.type == NODE_TYPE.NAME) {
            item.text = fixNameIfNeed(item.text);
        }
    }
    
    $callback.onNext(nodeList);
    $callback.onCompletion();
}

function parseHeaderBoundColumns(list, options) {
    let anchors = findHeaderAnchors(list, options.nameHeaderPattern, options.amountHeaderPattern);
    if (anchors == undefined) return list;

    let nameAnchor = anchors.nameAnchor;
    let amountAnchor = anchors.amountAnchor;

    let sameRowRightNodes = list.filter(function(node) {
        return node !== amountAnchor &&
            isSameRow(amountAnchor.rect, node.rect) &&
            node.rect.x >= amountAnchor.rect.x + amountAnchor.rect.width * 0.5;
    });

    let rightAnchor = options.rightHeaderPattern
        ? sameRowRightNodes.find(function(node) { return options.rightHeaderPattern.test(node.text); })
        : undefined;
    let statusAnchor = options.amountStatusPattern
        ? sameRowRightNodes.find(function(node) { return options.amountStatusPattern.test(node.text); })
        : undefined;

    let amountLeft = amountAnchor.rect.x;
    let amountRight;
    if (rightAnchor != undefined) {
        amountRight = rightAnchor.rect.x;
    } else if (statusAnchor != undefined) {
        amountRight = statusAnchor.rect.x + statusAnchor.rect.width + amountAnchor.rect.height;
    }

    var amountEntries = [];
    for (const item of list) {
        if (!isUnder(amountAnchor.rect, item.rect)) continue;
        if (!isInAmountColumn(item.rect, amountAnchor.rect, nameAnchor.rect, amountLeft, amountRight)) continue;
        let normalizedAmount = parseAmountText(item.text);
        if (normalizedAmount == null) continue;
        amountEntries.push({ node: item, normalizedAmount: normalizedAmount });
    }

    amountEntries.sort(function(a, b) {
        return a.node.rect.y - b.node.rect.y;
    });

    // 过滤紧贴在金额下方的次行数字（例如当日收益为 0.00 无正负号的情况）
    var lastEntry;
    amountEntries = amountEntries.filter(function(entry) {
        if (lastEntry != undefined) {
            let space = entry.node.rect.y - lastEntry.node.rect.y - lastEntry.node.rect.height;
            let minSpacing = Math.max(lastEntry.node.rect.height * 1.1, 8);
            if (space < minSpacing) {
                return false;
            }
        }
        lastEntry = entry;
        return true;
    });

    var nameItems = list.filter(function(item) {
        return isSameColumnAndUnder(nameAnchor.rect, item.rect);
    });
    nameItems.sort(function(a, b) {
        return a.rect.y - b.rect.y;
    });

    for (var i = 0; i < amountEntries.length; i++) {
        let entry = amountEntries[i];
        let anchor = entry.node;
        let nextAnchor = (i + 1 < amountEntries.length) ? amountEntries[i + 1].node : undefined;

        let firstIdx = nameItems.findIndex(function(item) {
            return item.type == 0 &&
                !isExcludedName(item.text, options.excludedNamePattern) &&
                isSameRowAndBefore(anchor.rect, item.rect);
        });
        if (firstIdx < 0) continue;

        var matchedNames = [nameItems[firstIdx]];
        var prevLine = nameItems[firstIdx];

        if (options.allowMultiLineName) {
            for (var j = firstIdx + 1; j < nameItems.length; j++) {
                let candidate = nameItems[j];
                if (candidate.type != 0) break;
                if (nextAnchor != undefined && candidate.rect.y + candidate.rect.height * 0.5 >= nextAnchor.rect.y) {
                    break;
                }
                if (candidate.rect.x + candidate.rect.width > anchor.rect.x) continue;

                let gap = candidate.rect.y - prevLine.rect.y - prevLine.rect.height;
                let maxGap = Math.max(prevLine.rect.height, anchor.rect.height) * 0.6;
                if (gap > maxGap) break;

                if (!isExcludedName(candidate.text, options.excludedNamePattern)) {
                    matchedNames.push(candidate);
                    prevLine = candidate;
                }
            }
        }

        var preItem = matchedNames[0];
        preItem.isHead = true;
        preItem.source = options.source;
        preItem.type = NODE_TYPE.NAME;
        for (var k = 1; k < matchedNames.length; k++) {
            matchedNames[k].type = NODE_TYPE.NAME;
            preItem.next = matchedNames[k];
            preItem = matchedNames[k];
        }
        anchor.text = entry.normalizedAmount;
        anchor.type = NODE_TYPE.AMOUNT;
        preItem.next = anchor;
    }

    return list;
}

function findHeaderAnchors(list, nameHeaderPattern, amountHeaderPattern) {
    let amountCandidates = list.filter(function(node) { return amountHeaderPattern.test(node.text); });
    let nameCandidates = list.filter(function(node) { return nameHeaderPattern.test(node.text); });
    if (amountCandidates.length === 0 || nameCandidates.length === 0) {
        return undefined;
    }

    for (const amountAnchor of amountCandidates) {
        let matchedName = nameCandidates.find(function(nameAnchor) {
            return nameAnchor !== amountAnchor &&
                nameAnchor.rect.x < amountAnchor.rect.x &&
                isSameRow(nameAnchor.rect, amountAnchor.rect);
        });
        if (matchedName != undefined) {
            return { nameAnchor: matchedName, amountAnchor: amountAnchor };
        }
    }

    return { nameAnchor: nameCandidates[0], amountAnchor: amountCandidates[0] };
}

function isInAmountColumn(rect, amountAnchorRect, nameAnchorRect, amountLeft, amountRight) {
    if (amountRight == undefined) {
        return isSameColumn(amountAnchorRect, rect);
    }
    let rightEdge = rect.x + rect.width;
    return rightEdge > amountLeft &&
        rect.x > nameAnchorRect.x + nameAnchorRect.width &&
        rightEdge <= amountRight;
}

function isExcludedName(text, excludedPattern) {
    return excludedPattern != undefined && excludedPattern.test(text);
}

function normalizeRuleName(name) {
    if (name == undefined) return "";
    return String(name)
        .replace(/（/g, "(")
        .replace(/）/g, ")");
}

function parseAmountText(text) {
    if (text == undefined) return null;
    var str = String(text).trim();
    if (str.length === 0 || str.includes("+") || str.includes("-") || str.includes("%")) {
        return null;
    }
    str = str.replace(/,/g, "");
    // 有些 "," 会被识别成 "."，处理成仅保留最后一个 "."
    var pointCount = 0;
    str = str.split("").reverse().filter(function(char) {
        if (char === ".") {
            pointCount += 1;
        }
        if (char === "." && pointCount > 1) {
            return false;
        }
        return true;
    }).reverse().join("");
    return isDouble(str) ? str : null;
}

function handleLegacyTextNode(nodeList, allText) {
    if (/名称.+金额\/昨日收益/.test(allText)) { // 支付宝基金持仓列表
        nodeList = handleByNameAndAmount(nodeList, /金额\/昨日收益/, /名称/, false, true, 1);
    } else if (/(名称代码|代码名称).+市值 ?[\/|] ?数量|市值 ?[\/|] ?数量.+(名称代码|代码名称)/.test(allText)) { // 港美股券商持仓列表
        nodeList = handleByNameAndAmount(nodeList, /市值 ?[\/|] ?数量/, /名称代码|代码名称/, true, false, 2);
    } else if (/金额\/今日收益/.test(allText)) { // 京东金融基金持仓列表
        nodeList = handleByNameAndAmount(nodeList, /金额\/今日收益/, /持有收益率排序/, false, true, 1);
    } else if (/(证券|名称) ?\/ ?市值| 市值/.test(allText)) { // 国内证券 App 持仓列表
        nodeList = handleByCommon(nodeList, /(证券|名称) ?\/ ?市值|^市值/, 2);
    } else if (/公募基金资产/.test(allText)) { // 蜻蜓点金基金持仓列表
        nodeList = handleByCommon2(nodeList, /交易查询/, 0, 1);
    } else if (/资产明细/.test(allText)) { // 腾讯理财通基金列表
        nodeList = handleByCommon2(nodeList, /资产明细/, 1, 1);
    } else if (/金额.+昨日收益.+持仓收益\/率/.test(allText)) { // 招商银行基金持仓列表
        nodeList = handleByCommon3(nodeList, /^金额$/, 1);
    } else if (/交易平台.+Web3.+现货/.test(allText)) { // 币安交易所现货列表
        nodeList = handleByCurrency(nodeList, /^资产$/, 3);
    } else if (/(赚币.+按币种|按币种.+赚币)/.test(allText)) { // 欧易交易所
        nodeList = handleByCurrency(nodeList, /^按币种/, 3);
    } else if (/资金账户.+HyperCard.+全部资产/.test(allText)) { // HyperPay 钱包
        nodeList = handleByCurrency(nodeList, /^全部资产$/, 3);
    }
    return nodeList;
}

function handleByCurrency(list, keyOfCurrency, source) {
    // 查找锚点-金额
    let amountAnchor = list.find(node => keyOfCurrency.test(node.text));
    if (amountAnchor == undefined) return list;
    
    // 筛选出与锚点同列，且在其下方的文本
    var amountItems = list.filter(function(item) {
        return isUnder(amountAnchor.rect, item.rect) && isNumberAndNotZero(item);
    });
    
    // 按 y 坐标升序排序
    amountItems.sort((a, b) => a.rect.y - b.rect.y);
    
    // 选出与金额同行的，成对标记
    for (const anchor of amountItems) {
        let items = list.filter(function(item) {
            return isSameRowAndBefore(anchor.rect, item.rect) && isCurrency(item);
        });
        if (items.length > 0) {
            var preItem = items[0];
            preItem.isHead = true;
            preItem.text = fixCurrencyIfNeed(preItem.text);
            preItem.source = source;
            preItem.type = 1;
            
            anchor.type = 2;
            preItem.next = anchor;
        }
    }
    
    return list;
}

function handleByCommon3(list, keyOfAnchor, source) {
    // 查找锚点
    let anchor = list.find(node => keyOfAnchor.test(node.text));
    if (anchor == undefined) return list;
    
    // 筛选出与锚点同列的文本
    var items = list.filter(function(item) {
        return isSameColumn(anchor.rect, item.rect);
    });
    
    // 将筛选结果以 y 进行升序排序
    items.sort((a, b) => a.rect.y - b.rect.y);
    
    for (var index = 0; index < items.length; index++) {
        // 先找锚点
        if (!keyOfAnchor.test(items[index].text)) {
            continue;
        }
        // 首尾的锚点无效
        if (index == 0 || index == items.length - 1) {
            continue;
        }
        // 确认锚点下方为数字
        if (!isNumber(items[index + 1])) {
            continue;
        }
        
        items[index + 1].type = 2;
        items[index - 1].type = 1;
        items[index - 1].isHead = true;
        items[index - 1].source = source;
        items[index - 1].next = items[index + 1];
    }
    
    return list;
}

function handleByCommon2(list, keyOfAnchor, space, source) {
    // 查找锚点
    let anchor = list.find(node => keyOfAnchor.test(node.text));
    if (anchor == undefined) return list;
    
    // 筛选出与锚点同列，且在其下方的文本
    var items = list.filter(function(item) {
        return isSameColumnAndUnder(anchor.rect, item.rect);
    });
    
    // 将筛选结果以 y 进行升序排序
    items.sort((a, b) => a.rect.y - b.rect.y);
    
    // 查找筛选结果中第一个纯数字文本
    let indexOfFirstNumber = items.findIndex(item => isNumber(item));
    if (indexOfFirstNumber < 0) return list;
    
    // 如果 index 为 0，则这一条记录无效
    let startIndex = (indexOfFirstNumber > (0 + space)) ? (indexOfFirstNumber - (1 + space)) : (indexOfFirstNumber + 1);
    var indexOfName = startIndex;
    // 先找纯数字文本，再往上标记标题
    for (var index = startIndex; index < items.length; index++) {
        if (isNumber(items[index])) {
            items[index].type = 2;
            indexOfName = index - (1 + space);
            items[indexOfName].type = 1;
            items[indexOfName].isHead = true;
            items[indexOfName].source = source;
            items[indexOfName].next = items[index];
        }
    }
    
    return list;
}
                                     
function handleByCommon(list, keyOfAnchor, source) {
    // 查找锚点
    let anchor = list.find(node => keyOfAnchor.test(node.text));
    if (anchor == undefined) return list;
    
    // 筛选出与锚点同列，且在其下方的文本
    var items = list.filter(function(item) {
        return isSameColumnAndUnder(anchor.rect, item.rect);
    });
    
    // 将筛选结果以 y 进行升序排序
    items.sort((a, b) => a.rect.y - b.rect.y);
    
    // 查找筛选结果中第一个纯数字文本
    let indexOfFirstNumber = items.findIndex(item => isNumber(item));
    if (indexOfFirstNumber < 0) return list;
    
    // 将查找结果下一个文本定为资产名称
    // 接着找下一个纯数字文本，成对标记
    // 依次类推，直到筛选结果遍历完全
    let startIndex = indexOfFirstNumber + 1;
    var indexOfName = startIndex;
    var spacing = 0;
    var count = 0;
    for (var index = startIndex; index < items.length; index++) {
        if (isNumber(items[index])) {
            items[index].type = 2;
            items[indexOfName].type = 1;
            items[indexOfName].isHead = true;
            items[indexOfName].source = source;
            items[indexOfName].next = items[index];
            
            count += 1;
            let rect = items[indexOfName].rect;
            spacing += items[index].rect.y - rect.y - rect.height;
            
            indexOfName = index + 1;
        }
    }
    
    if (count > 0) {
        // 计算出名称与市值文本之间的平均间距，反推第一个资产名称是否存在
        let avgSpace = spacing / count;
        let allowableErrValue = 2;
        for (var index = 0; index < indexOfFirstNumber; index++) {
            let rect = items[index].rect;
            let space = items[indexOfFirstNumber].rect.y - rect.y - rect.height;
            if (Math.abs(avgSpace - space) < allowableErrValue) {
                items[index].type = 1;
                items[index].isHead = true;
                items[index].source = source;
                items[indexOfFirstNumber].type = 2;
                items[index].next = items[indexOfFirstNumber];
                break;
            }
        }
    } else {
        // 可能只存在一条持仓记录
        // 直接取第一个为名称
        if (indexOfFirstNumber > 0) {
            items[indexOfFirstNumber].type = 2;
            items[0].type = 1;
            items[0].isHead = true;
            items[0].source = source;
            items[0].next = items[indexOfFirstNumber];
        }
    }
    
    return list;
}

function handleByNameAndAmount(list, keyOfAmount, keyOfName, fixAmount, fixName, source) {
    // 查找锚点-金额
    let amountAnchor = list.find(node => keyOfAmount.test(node.text));
    if (amountAnchor == undefined) return list;
    
    // 筛选出与锚点同列，且在其下方的文本
    var amountItems = list.filter(function(item) {
        return isSameColumnAndUnder(amountAnchor.rect, item.rect) && isNumber(item);
    });
    
    // 按 y 坐标升序排序
    amountItems.sort((a, b) => a.rect.y - b.rect.y);
    
    if (fixAmount) {
        amountItems = fixAmountColumn(amountItems);
    }
    
    // 间距 space 太近的不要
    let minItemSpacing = 16;
    var lastItem;
    amountItems = amountItems.filter(function(item) {
        var result = true;
        if (lastItem != undefined) {
            let space = item.rect.y - lastItem.rect.y - lastItem.rect.height;
            if (space < minItemSpacing) {
                result = false;
            }
        }
        if (result) {
            lastItem = item;
        }
        return result;
    });
    
    // 查找锚点-名称
    let nameAnchor = list.find(node => keyOfName.test(node.text));
    if (nameAnchor == undefined) return list;
    
    // 筛选出与锚点同列，且在其下方的文本
    var nameItems = list.filter(item => isSameColumnAndUnder(nameAnchor.rect, item.rect));
    
    // 按 y 坐标升序排序
    nameItems.sort((a, b) => a.rect.y - b.rect.y);
    
    // 从名称中选出与金额同行的，成对标记
    for (const anchor of amountItems) {
        let items = nameItems.filter(function(item) {
            let isNotName = /^(蚂蚁理财)|(蚂蚊理财)|(组合)|(金选)|(釜选)|(超额收益)/.test(item.text);
            let isSecLine = fixName && isSameRowAndUnder(anchor.rect, item.rect, 6);
            return !isNotName && (isSameRowAndBefore(anchor.rect, item.rect) || isSecLine);
        });
        if (items.length > 0) {
            var preItem = items[0];
            preItem.isHead = true;
            preItem.source = source;
            preItem.type = 1;
            for (var index = 1; index < items.length; index++) {
                items[index].type = 1;
                preItem.next = items[index];
                preItem = items[index];
            }
            anchor.type = 2;
            preItem.next = anchor;
        }
    }
    
    return list;
}

function fixAmountColumn(list) {
    // 筛选出同行左侧文本
    var newItems = [];
    var lastItem;
    
    for (const item of list) {
        if (lastItem == undefined) {
            lastItem = item;
            continue;
        }
        
        var appendItem;
        if (isSameRow(item.rect, lastItem.rect)) {
            if (lastItem.rect.x < item.rect.x) {
                appendItem = lastItem;
            } else {
                appendItem = item;
            }
            lastItem = undefined;
        } else {
            appendItem = lastItem;
            lastItem = item;
        }
        newItems.push(appendItem);
    }
    
    return newItems;
}

function isCurrency(node) {
    return /[a-zA-Z]{2,}/.test(node.text);
}

function isNumberAndNotZero(node) {
    return isNumber(node) && node.text > 0;
}

function isNumber(node) {
    if (node.text.includes("+") || node.text.includes("-")) {
        return false;
    }
    let string = rebuildTextToNum(node.text);
    if (isDouble(string)) {
        node.text = string;
        return true;
    }
    return false;
}

function isDouble(str) {
    return /^\d+(\.\d+)?$/.test(str);
}

function rebuildTextToNum(text) {
    var string = text;
    if (string.includes(",")) {
        string = string.replace(",", "");
    }
    // 有些 "," 会被识别成 "."，处理成仅保留最后一个 "."
    var pointCount = 0;
    string = string.split('').reverse().filter(function(char) {
        if (char == '.') {
            pointCount += 1;
        }
        if (char == '.' && pointCount > 1) {
            return false;
        }
        return true;
    }).reverse().join('');
    return string;
}

function isSameRowAndUnder(anchorRect, rect, allowableErrSpace) {
    let space = rect.y - anchorRect.y - anchorRect.height
    return space > 0 && space <= allowableErrSpace
}

function isSameRowAndBefore(anchorRect, rect) {
    if (rect.x + rect.width > anchorRect.x) {
        return false;
    }
    if (rect.y > anchorRect.y + anchorRect.height) {
        return false;
    }
    if (rect.y + rect.height < anchorRect.y) {
        return false;
    }
    return true;
}

function isSameColumnAndUnder(anchorRect, rect) {
    if (rect.y < anchorRect.y + anchorRect.height) {
        return false;
    }
    return isSameColumn(anchorRect, rect);
}

function isUnder(anchorRect, rect) {
    if (rect.y >= anchorRect.y + anchorRect.height) {
        return true;
    }
    return false;
}

function isSameRow(anchorRect, rect) {
    if (rect.y > anchorRect.y + anchorRect.height) {
        return false;
    }
    if (rect.y + rect.height < anchorRect.y) {
        return false;
    }
    return true;
}

function isSameColumn(anchorRect, rect) {
    if (rect.x >= anchorRect.x + anchorRect.width) {
        return false;
    }
    if (rect.x + rect.width <= anchorRect.x) {
        return false;
    }
    return true;
}

function fixCurrencyIfNeed(currency) {
    var fixedCurrency = currency.replace(/[^a-zA-Z]/g, "");
    return fixedCurrency.toUpperCase();
}

function fixNameIfNeed(name) {
    var fixedName = name.replace(" ", "");
    fixedName = fixedName.replace(/[\(（]?QD[0-9a-zD-Z]{0,2}[\)）]?(?=[AC]?)$/, "(QDII)");
    fixedName = fixedName.replace(/^夭弘/, "天弘");
    fixedName = fixedName.replace(/创山板/, "创业板");
    fixedName = fixedName.replace(/[\(（]净值[：:][0-9\.]+[\)）]/, "");
    return fixedName;
}

function main() {
    handleTextNode();
}
