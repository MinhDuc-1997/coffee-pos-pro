<?php
/**
 * Cà Phê POS Pro — Synology Web Station PHP Sync API (Dành cho mọi dòng NAS kể cả không có Docker!)
 * Chỉ cần copy cả thư mục coffee-pos-pro vào /web/coffee-pos/ trên Synology NAS.
 * Endpoint tự động: http://<IP-NAS>/coffee-pos/nas-server/api.php
 */
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, X-NAS-Secret, Authorization');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// Tùy chọn: đặt mã bí mật nếu mở ra ngoài Internet (VD: 'quan123456')
$NAS_SECRET = '';
$reqSecret = isset($_SERVER['HTTP_X_NAS_SECRET']) ? $_SERVER['HTTP_X_NAS_SECRET'] : (isset($_GET['secret']) ? $_GET['secret'] : '');
if ($NAS_SECRET !== '' && $reqSecret !== $NAS_SECRET) {
    http_response_code(401);
    echo json_encode(['error' => 'Sai mã bí mật NAS']);
    exit;
}

$dataDir = __DIR__ . '/data';
$backupDir = $dataDir . '/backups';
if (!is_dir($dataDir)) @mkdir($dataDir, 0775, true);
if (!is_dir($backupDir)) @mkdir($backupDir, 0775, true);

$action = isset($_GET['action']) ? $_GET['action'] : 'health';
$storeId = isset($_GET['store']) ? preg_replace('/[^a-zA-Z0-9_-]/', '', $_GET['store']) : 'quan-cafe-01';
if ($storeId === '') $storeId = 'quan-cafe-01';

if ($action === 'health') {
    echo json_encode(['ok' => true, 'server' => 'Synology-PHP-POS', 'time' => round(microtime(true) * 1000)]);
    exit;
}

if ($action === 'sync') {
    $file = $dataDir . '/store_' . $storeId . '.json';
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        if (!file_exists($file)) { echo 'null'; exit; }
        echo file_get_contents($file);
        exit;
    }
    if ($_SERVER['REQUEST_METHOD'] === 'PUT' || $_SERVER['REQUEST_METHOD'] === 'POST') {
        $raw = file_get_contents('php://input');
        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            http_response_code(400);
            echo json_encode(['error' => 'Payload không hợp lệ']);
            exit;
        }
        $tmp = $file . '.tmp';
        file_put_contents($tmp, $raw, LOCK_EX);
        rename($tmp, $file);
        // Sao lưu tự động mỗi ngày
        $bk = $backupDir . '/store_' . $storeId . '_' . date('Y-m-d') . '.json';
        @file_put_contents($bk, $raw);
        echo json_encode(['ok' => true, 'updatedAt' => isset($decoded['updatedAt']) ? $decoded['updatedAt'] : round(microtime(true) * 1000)]);
        exit;
    }
}

if ($action === 'print') {
    $qFile = $dataDir . '/print_' . $storeId . '.json';
    $queue = file_exists($qFile) ? json_decode(file_get_contents($qFile), true) : [];
    if (!is_array($queue)) $queue = [];

    // Dọn lệnh quá 2 phút
    $cutoff = round(microtime(true) * 1000) - 120000;
    $queue = array_filter($queue, function($j) use ($cutoff) {
        return isset($j['createdAt']) && $j['createdAt'] > $cutoff;
    });

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        echo json_encode(array_values($queue));
        exit;
    }
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        $job = json_decode(file_get_contents('php://input'), true);
        if (!is_array($job) || empty($job['id'])) {
            http_response_code(400);
            echo json_encode(['error' => 'Thiếu job.id']);
            exit;
        }
        $queue[$job['id']] = $job;
        file_put_contents($qFile, json_encode($queue), LOCK_EX);
        echo json_encode(['ok' => true, 'id' => $job['id']]);
        exit;
    }
    if ($_SERVER['REQUEST_METHOD'] === 'DELETE') {
        $jobId = isset($_GET['id']) ? $_GET['id'] : '';
        if ($jobId !== '' && isset($queue[$jobId])) {
            unset($queue[$jobId]);
            file_put_contents($qFile, json_encode($queue), LOCK_EX);
        }
        echo json_encode(['ok' => true]);
        exit;
    }
}

http_response_code(400);
echo json_encode(['error' => 'Unknown action']);
