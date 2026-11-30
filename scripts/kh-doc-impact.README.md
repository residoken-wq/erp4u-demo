# Kiểm tra ảnh hưởng tài liệu Knowledge Hub

Chạy từ thư mục gốc của repo. Danh sách file thay đổi có một đường dẫn trên mỗi dòng.

    node scripts/kh-doc-impact.mjs --files changed-files.txt --body pr-body.txt

Có thể truyền danh sách file qua stdin khi bỏ `--files`. Tham số `--body` là tùy chọn. Chạy kiểm thử bằng lệnh:

    node --test scripts/__tests__/kh-doc-impact.test.mjs
