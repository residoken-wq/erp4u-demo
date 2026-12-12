export function numberToWords(num: number): string {
    if (num === 0) return "không đồng";
    if (!Number.isFinite(num)) return String(num);

    const isNegative = num < 0;
    let n = Math.floor(Math.abs(num)); // Handle absolute, no decimals for simple words

    if (n === 0) return "Không đồng";
    if (n >= 1e18) return String(num);

    const ones = ["", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
    const tens = ["", "mười", "hai mươi", "ba mươi", "bốn mươi", "năm mươi", "sáu mươi", "bảy mươi", "tám mươi", "chín mươi"];
    const blocks = ["", "nghìn", "triệu", "tỷ", "nghìn", "triệu"];

    let word = "";
    let blockCount = 0;

    function readBlock(blockVal: number, full: boolean): string {
        let res = "";
        const h = Math.floor(blockVal / 100);
        const t = Math.floor((blockVal % 100) / 10);
        const o = blockVal % 10;

        if (full || h > 0) {
            res += (h === 0 ? "không" : ones[h]) + " trăm ";
        }

        if (t === 0) {
            if (o > 0 && (full || h > 0)) res += "lẻ ";
            if (o > 0) res += ones[o];
        } else if (t === 1) {
            res += "mười ";
            if (o === 5) res += "lăm";
            else if (o > 0) res += ones[o];
        } else {
            res += tens[t] + " ";
            if (o === 1) res += "mốt";
            else if (o === 5) res += "lăm";
            else if (o > 0) res += ones[o];
        }

        return res.trim();
    }

    while (n > 0) {
        const block = n % 1000;
        if (block > 0) {
            const blockStr = readBlock(block, n >= 1000);
            const unit = blocks[blockCount];
            word = (unit ? `${blockStr} ${unit}` : blockStr) + (word ? ` ${word}` : "");
        } else if (n >= 1000 && blockCount === 3) {
            word = word ? `tỷ ${word}` : "tỷ";
        }
        n = Math.floor(n / 1000);
        blockCount++;
    }

    word = word.trim() + " đồng";
    word = word.replace(/ {2,}/g, " ");

    if (isNegative) {
        return "Âm " + word;
    }
    return word.charAt(0).toUpperCase() + word.slice(1);
}
