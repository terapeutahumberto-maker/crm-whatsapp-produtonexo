<?php
/**
 * crm_bridge.php — ponte entre o CRM da Vetor Nexo (VPS Oracle) e a Lívia/agenda (Hostinger).
 *
 * Onde fica: dna.vetornexo.com.br/livia/crm_bridge.php (mesma pasta do webhook da Lívia).
 * O que faz:
 *   GET  ?r=saude                 -> confere se a ponte está no ar
 *   GET  ?r=agenda                -> agendamentos e dias travados (data/agenda.json)
 *   GET  ?r=conversas&desde=UNIX  -> conversas da Lívia (data/leads/*.json)
 *   POST ?r=acao                  -> mexe na agenda com as MESMAS regras do painel agenda.vetornexo.com.br
 *                                    (novo, confirmar, cancelar, atendido, presenca, bloquear, desbloquear, avisar)
 *
 * O que NÃO faz: não lê nem altera o webhook, o prompt, a chave ou o modelo de IA da Lívia.
 * Só lê o wa_config.php para mandar o aviso ao paciente, e só se "permitir_aviso_whatsapp" estiver ligado.
 *
 * Segurança:
 *   - Exige o cabeçalho X-Crm-Token. O servidor guarda só o SHA-256 do token, em crm_bridge.json,
 *     FORA da pasta pública (/home/USUARIO/crm_bridge.json) ou, em último caso, em livia/data/ (bloqueada pelo .htaccess).
 *   - HTTPS obrigatório (o .htaccess da pasta livia recusa POST sem HTTPS).
 *   - 10 erros de token por IP = bloqueio de 15 minutos. Lista opcional de IPs permitidos.
 *   - Toda gravação da agenda acontece dentro de um único lock de arquivo e guarda uma cópia antes.
 *
 * Formato do crm_bridge.json:
 *   {"token_sha256": "<sha256 do token em hexadecimal>", "ips_permitidos": [], "permitir_escrita": true,
 *    "permitir_aviso_whatsapp": false}
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
date_default_timezone_set('America/Bahia');

const BRIDGE_VERSAO = '1.0.0';
const SLOT_MIN = 30;
const VALORES = ['consulta' => 250, 'acompanhamento' => 100];
const CIDADES_MANUAIS = ['gandu', 'camamu'];
const MAX_MSGS_CONVERSA = 60;

if (!defined('BRIDGE_DIR_DATA')) define('BRIDGE_DIR_DATA', __DIR__ . '/data');
if (!defined('BRIDGE_ARQ_CONFIG')) define('BRIDGE_ARQ_CONFIG', '');

function responder(int $code, array $dados): void {
    http_response_code($code);
    echo json_encode($dados, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function arq_agenda(): string { return BRIDGE_DIR_DATA . '/agenda.json'; }

/* ------------------------------------------------------------------ config */
function bridge_config(): array {
    $alts = [];
    if (BRIDGE_ARQ_CONFIG !== '') $alts[] = BRIDGE_ARQ_CONFIG;
    $alts[] = dirname(__DIR__, 4) . '/crm_bridge.json';   // /home/USUARIO/crm_bridge.json (fora do public_html)
    $alts[] = BRIDGE_DIR_DATA . '/crm_bridge.json';        // pasta data (bloqueada pelo .htaccess)
    foreach ($alts as $a) {
        if (@is_file($a)) {
            $j = json_decode((string)@file_get_contents($a), true);
            if (is_array($j)) return $j;
        }
    }
    return [];
}

/* ------------------------------------------------------------- bloqueio IP */
function ip_cliente(): string { return (string)($_SERVER['REMOTE_ADDR'] ?? '0'); }
function arq_falhas(): string { return BRIDGE_DIR_DATA . '/crm_bridge_falhas.json'; }
function falhas_ler(): array {
    $j = @json_decode((string)@file_get_contents(arq_falhas()), true);
    return is_array($j) ? $j : [];
}
function ip_bloqueado(): bool {
    $f = falhas_ler()[ip_cliente()] ?? null;
    return is_array($f) && (int)$f['n'] >= 10 && (time() - (int)$f['ts']) < 900;
}
function registrar_falha(): void {
    $todas = falhas_ler();
    $ip = ip_cliente();
    $f = $todas[$ip] ?? ['n' => 0, 'ts' => 0];
    if ((time() - (int)$f['ts']) >= 900) $f = ['n' => 0, 'ts' => 0];
    $f['n'] = (int)$f['n'] + 1;
    $f['ts'] = time();
    $todas[$ip] = $f;
    foreach ($todas as $k => $v) { if ((time() - (int)($v['ts'] ?? 0)) > 86400) unset($todas[$k]); }
    @file_put_contents(arq_falhas(), json_encode($todas), LOCK_EX);
}

function autenticar(array $cfg): void {
    $hashCfg = strtolower(trim((string)($cfg['token_sha256'] ?? '')));
    if (!preg_match('/^[0-9a-f]{64}$/', $hashCfg)) {
        responder(503, ['ok' => false, 'erro' => 'ponte_nao_configurada']);
    }
    $ips = $cfg['ips_permitidos'] ?? [];
    if (is_array($ips) && $ips && !in_array(ip_cliente(), $ips, true)) {
        responder(403, ['ok' => false, 'erro' => 'ip_nao_permitido']);
    }
    if (ip_bloqueado()) responder(429, ['ok' => false, 'erro' => 'muitas_tentativas']);

    $token = (string)($_SERVER['HTTP_X_CRM_TOKEN'] ?? '');
    if ($token === '') {
        $auth = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
        if (stripos($auth, 'Bearer ') === 0) $token = trim(substr($auth, 7));
    }
    if ($token === '' || !hash_equals($hashCfg, hash('sha256', $token))) {
        registrar_falha();
        responder(401, ['ok' => false, 'erro' => 'token_invalido']);
    }
}

/* ------------------------------------------------------------------ agenda */
function agenda_normalizar($j): array {
    if (!is_array($j)) $j = [];
    if (!isset($j['agendamentos']) || !is_array($j['agendamentos'])) $j['agendamentos'] = [];
    if (!isset($j['bloqueios']) || !is_array($j['bloqueios'])) $j['bloqueios'] = [];
    return $j;
}

function agenda_ler(): array {
    if (!is_file(arq_agenda())) return agenda_normalizar([]);
    $fp = @fopen(arq_agenda(), 'r');
    if (!$fp) return agenda_normalizar([]);
    flock($fp, LOCK_SH);
    $bruto = stream_get_contents($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    return agenda_normalizar(json_decode((string)$bruto, true));
}

/**
 * Lê, altera e grava a agenda dentro de UM lock exclusivo (sem corrida com o webhook e os painéis).
 * $fn recebe a agenda e devolve [agendaNova|null, resultado]. null = não grava.
 */
function agenda_transacao(callable $fn): array {
    $fp = @fopen(arq_agenda(), 'c+');
    if (!$fp) return ['ok' => false, 'erro' => 'nao_abriu_agenda'];
    if (!flock($fp, LOCK_EX)) { fclose($fp); return ['ok' => false, 'erro' => 'nao_travou_agenda']; }
    try {
        $bruto = (string)stream_get_contents($fp);
        $j = json_decode($bruto, true);
        if (trim($bruto) !== '' && !is_array($j)) {
            return ['ok' => false, 'erro' => 'agenda_corrompida_nada_gravado'];
        }
        [$nova, $resultado] = $fn(agenda_normalizar($j));
        if (is_array($nova)) {
            if (trim($bruto) !== '') @file_put_contents(BRIDGE_DIR_DATA . '/agenda.crm-bak.json', $bruto);
            $saida = json_encode($nova, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
            if ($saida === false) return ['ok' => false, 'erro' => 'falha_ao_montar_json'];
            ftruncate($fp, 0);
            rewind($fp);
            fwrite($fp, $saida);
            fflush($fp);
        }
        return $resultado;
    } finally {
        flock($fp, LOCK_UN);
        fclose($fp);
    }
}

function so_digitos(string $s): string { return (string)preg_replace('/\D+/', '', $s); }

/** Telefone brasileiro sem DDI (10 ou 11 dígitos) ganha o 55, como a Lívia grava. */
function normalizar_fone(string $s): string {
    $d = so_digitos($s);
    if ((strlen($d) === 10 || strlen($d) === 11) && strpos($d, '55') !== 0) return '55' . $d;
    return $d;
}

/** Aceita só data/hora que existem de verdade (ex.: recusa 99:99 ou 31/02). */
function data_hora_valida(string $data, string $hora): bool {
    $dt = DateTime::createFromFormat('!Y-m-d H:i', $data . ' ' . $hora);
    return $dt !== false && $dt->format('Y-m-d H:i') === $data . ' ' . $hora;
}

/** Mesmas regras do painel agenda.vetornexo.com.br: conflito de 30 min na mesma cidade e dia travado. */
function checar_horario(array $dados, string $cidade, string $inicio, string $ignorarId = ''): ?string {
    $novoIni = new DateTime($inicio);
    $novoFim = (clone $novoIni)->modify('+' . SLOT_MIN . ' minutes');
    foreach ($dados['agendamentos'] as $a) {
        if (($a['status'] ?? '') === 'cancelado') continue;
        if ((string)($a['id'] ?? '') === $ignorarId) continue;
        if (strtolower((string)($a['cidade'] ?? '')) !== $cidade) continue;
        try { $ai = new DateTime((string)($a['inicio'] ?? '')); } catch (Exception $e) { continue; }
        $af = (clone $ai)->modify('+' . SLOT_MIN . ' minutes');
        if ($novoIni < $af && $ai < $novoFim) {
            return 'Já existe consulta nesse horário: ' . (string)($a['nome'] ?? '') . ' às ' . substr((string)$a['inicio'], 11, 5) . '.';
        }
    }
    $dia = $novoIni->format('Y-m-d');
    foreach ($dados['bloqueios'] as $b) {
        if ((string)($b['data'] ?? '') !== $dia) continue;
        $bc = strtolower((string)($b['cidade'] ?? ''));
        if ($bc === '' || $bc === $cidade) {
            return 'Esse dia está travado' . (!empty($b['motivo']) ? ' (' . $b['motivo'] . ')' : '') . '. Libere o dia primeiro.';
        }
    }
    return null;
}

/** Aviso ao paciente pelo número da Lívia (igual ao painel da agenda). */
function avisar_paciente(string $fone, string $texto): int {
    $cfg = @include __DIR__ . '/wa_config.php';
    if (!is_array($cfg) || empty($cfg['access_token']) || empty($cfg['phone_number_id'])) return 0;
    $corpo = json_encode([
        'messaging_product' => 'whatsapp',
        'recipient_type'    => 'individual',
        'to'                => $fone,
        'type'              => 'text',
        'text'              => ['body' => mb_substr($texto, 0, 900)],
    ], JSON_UNESCAPED_UNICODE);
    $ch = curl_init('https://graph.facebook.com/' . ($cfg['graph_version'] ?? 'v21.0') . '/' . $cfg['phone_number_id'] . '/messages');
    curl_setopt_array($ch, [
        CURLOPT_POST => true, CURLOPT_POSTFIELDS => $corpo,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Authorization: Bearer ' . $cfg['access_token']],
        CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20,
    ]);
    curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return $code;
}

function executar_acao(array $in, array $cfg): array {
    $acao = (string)($in['acao'] ?? '');
    $podeAvisar = !empty($cfg['permitir_aviso_whatsapp']);

    if ($acao === 'bloquear' || $acao === 'desbloquear') {
        $data = (string)($in['data'] ?? '');
        $cidade = strtolower(trim((string)($in['cidade'] ?? '')));
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $data) || !data_hora_valida($data, '00:00')) return ['ok' => false, 'erro' => 'Data inválida.'];
        if ($cidade !== '' && !in_array($cidade, CIDADES_MANUAIS, true)) return ['ok' => false, 'erro' => 'Cidade inválida.'];
        return agenda_transacao(function (array $d) use ($acao, $data, $cidade, $in) {
            if ($acao === 'bloquear') {
                foreach ($d['bloqueios'] as $b) {
                    if ((string)($b['data'] ?? '') === $data && strtolower((string)($b['cidade'] ?? '')) === $cidade) {
                        return [null, ['ok' => true, 'mensagem' => 'Esse dia já estava travado.']];
                    }
                }
                $d['bloqueios'][] = ['data' => $data, 'cidade' => $cidade,
                    'motivo' => mb_substr(trim((string)($in['motivo'] ?? '')), 0, 120), 'criado_em' => date('c'), 'origem' => 'crm'];
                return [$d, ['ok' => true, 'mensagem' => 'Dia travado.']];
            }
            $antes = count($d['bloqueios']);
            $d['bloqueios'] = array_values(array_filter($d['bloqueios'], function ($b) use ($data, $cidade) {
                return !((string)($b['data'] ?? '') === $data && strtolower((string)($b['cidade'] ?? '')) === $cidade);
            }));
            if (count($d['bloqueios']) === $antes) return [null, ['ok' => false, 'erro' => 'Não achei esse bloqueio.']];
            return [$d, ['ok' => true, 'mensagem' => 'Dia liberado.']];
        });
    }

    if ($acao === 'novo') {
        if (isset($in['nome']) && !is_string($in['nome'])) return ['ok' => false, 'erro' => 'Nome inválido.'];
        if (isset($in['telefone']) && !is_string($in['telefone']) && !is_int($in['telefone'])) return ['ok' => false, 'erro' => 'Telefone inválido.'];
        $nome = mb_substr(trim((string)($in['nome'] ?? '')), 0, 120);
        $fone = normalizar_fone((string)($in['telefone'] ?? ''));
        foreach (['cidade', 'data', 'hora', 'tipo', 'observacoes'] as $campo) {
            if (isset($in[$campo]) && !is_string($in[$campo])) return ['ok' => false, 'erro' => 'Campo inválido: ' . $campo . '.'];
        }
        $cidade = strtolower(trim((string)($in['cidade'] ?? '')));
        $data = (string)($in['data'] ?? '');
        $hora = substr((string)($in['hora'] ?? ''), 0, 5);
        $tipo = strtolower(trim((string)($in['tipo'] ?? 'consulta')));
        if ($nome === '') return ['ok' => false, 'erro' => 'Falta o nome.'];
        if ($fone !== '' && strlen($fone) < 12) return ['ok' => false, 'erro' => 'Telefone incompleto (use DDD + número).'];
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $data) || !preg_match('/^\d{2}:\d{2}$/', $hora) || !data_hora_valida($data, $hora)) return ['ok' => false, 'erro' => 'Data ou hora inválida.'];
        if (!in_array($cidade, CIDADES_MANUAIS, true)) return ['ok' => false, 'erro' => 'Escolha a cidade (Gandu ou Camamu).'];
        if (!isset(VALORES[$tipo])) return ['ok' => false, 'erro' => 'Tipo inválido (consulta ou acompanhamento).'];
        $inicio = $data . ' ' . $hora;
        return agenda_transacao(function (array $d) use ($nome, $fone, $cidade, $inicio, $tipo, $in) {
            $problema = checar_horario($d, $cidade, $inicio);
            if ($problema !== null) return [null, ['ok' => false, 'erro' => $problema]];
            $ids = [];
            foreach ($d['agendamentos'] as $x) { $ids[(string)($x['id'] ?? '')] = true; }
            do { $novoId = 'AG' . date('ymdHis') . (string)random_int(1000, 9999); } while (isset($ids[$novoId]));
            $novo = [
                'id' => $novoId,
                'nome' => $nome,
                'telefone' => $fone,
                'cidade' => $cidade,
                'inicio' => $inicio,
                'tipo' => $tipo,
                'status' => 'confirmado',
                'origem' => 'crm',
                'criado_em' => date('c'),
            ];
            $obs = mb_substr(trim((string)($in['observacoes'] ?? '')), 0, 500);
            if ($obs !== '') $novo['observacoes'] = $obs;
            $d['agendamentos'][] = $novo;
            return [$d, ['ok' => true, 'mensagem' => 'Consulta lançada.', 'agendamento' => $novo]];
        });
    }

    $id = (string)($in['id'] ?? '');
    if ($id === '') return ['ok' => false, 'erro' => 'Falta o id do agendamento.'];

    if ($acao === 'avisar') {
        if (!$podeAvisar) return ['ok' => false, 'erro' => 'Aviso por WhatsApp desligado na ponte.'];
        foreach (agenda_ler()['agendamentos'] as $a) {
            if ((string)($a['id'] ?? '') !== $id) continue;
            $quando = (new DateTime((string)$a['inicio']))->format('d/m \à\s H:i');
            $http = avisar_paciente((string)($a['telefone'] ?? ''), "Oi! Confirmando seu horário em {$quando}. Pode responder aqui se precisar mudar.");
            return $http === 200 ? ['ok' => true, 'mensagem' => 'Paciente avisado.'] : ['ok' => false, 'erro' => 'Falha ao avisar (http ' . $http . ').'];
        }
        return ['ok' => false, 'erro' => 'Agendamento não encontrado.'];
    }

    $avisarDepois = null;
    $res = agenda_transacao(function (array $d) use ($acao, $id, $in, $podeAvisar, &$avisarDepois) {
        foreach ($d['agendamentos'] as $i => $a) {
            if ((string)($a['id'] ?? '') !== $id) continue;
            if ($acao === 'cancelar') {
                if (($a['status'] ?? '') === 'cancelado') return [null, ['ok' => true, 'mensagem' => 'Já estava cancelado.']];
                $d['agendamentos'][$i]['status'] = 'cancelado';
                $d['agendamentos'][$i]['cancelado_em'] = date('c');
                if (!empty($in['avisar']) && $podeAvisar) $avisarDepois = $a;
                return [$d, ['ok' => true, 'mensagem' => 'Cancelado.', 'agendamento' => $d['agendamentos'][$i]]];
            }
            if ($acao === 'confirmar') {
                if (($a['status'] ?? '') === 'atendido') return [null, ['ok' => true, 'mensagem' => 'Essa consulta já foi atendida.']];
                if (($a['status'] ?? '') === 'cancelado') {
                    try {
                        $problema = checar_horario($d, strtolower((string)($a['cidade'] ?? '')), (string)$a['inicio'], $id);
                    } catch (Exception $e) { $problema = 'Horário salvo nesse agendamento é inválido.'; }
                    if ($problema !== null) return [null, ['ok' => false, 'erro' => $problema]];
                }
                $d['agendamentos'][$i]['status'] = 'confirmado';
                $d['agendamentos'][$i]['atualizado_em'] = date('c');
                return [$d, ['ok' => true, 'mensagem' => 'Confirmado.', 'agendamento' => $d['agendamentos'][$i]]];
            }
            if ($acao === 'atendido') {
                if (($a['status'] ?? '') === 'cancelado') return [null, ['ok' => false, 'erro' => 'Consulta cancelada: confirme de novo antes de marcar atendido.']];
                $d['agendamentos'][$i]['status'] = 'atendido';
                $d['agendamentos'][$i]['atendido_em'] = date('c');
                return [$d, ['ok' => true, 'mensagem' => 'Marcado como atendido.', 'agendamento' => $d['agendamentos'][$i]]];
            }
            if ($acao === 'presenca') {
                $v = (string)($in['v'] ?? '');
                if (!in_array($v, ['compareceu', 'faltou', 'remarcou'], true)) return [null, ['ok' => false, 'erro' => 'Presença inválida.']];
                $d['agendamentos'][$i]['comparecimento'] = $v;
                $d['agendamentos'][$i]['presenca_em'] = date('c');
                return [$d, ['ok' => true, 'mensagem' => 'Presença registrada.', 'agendamento' => $d['agendamentos'][$i]]];
            }
            return [null, ['ok' => false, 'erro' => 'Ação desconhecida.']];
        }
        return [null, ['ok' => false, 'erro' => 'Agendamento não encontrado.']];
    });

    if (!empty($res['ok']) && is_array($avisarDepois)) {
        $quando = (new DateTime((string)$avisarDepois['inicio']))->format('d/m \à\s H:i');
        $http = avisar_paciente((string)($avisarDepois['telefone'] ?? ''), "Oi! Seu horário de {$quando} foi cancelado. Quer que eu veja outro dia?");
        $res['mensagem'] .= $http === 200 ? ' Paciente avisado.' : ' Aviso ao paciente falhou (http ' . $http . ').';
    }
    return $res;
}

/* --------------------------------------------------------------- conversas */
function texto_msg($c): string {
    if (is_array($c)) {
        $partes = [];
        foreach ($c as $p) {
            if (is_array($p) && isset($p['text'])) $partes[] = (string)$p['text'];
            elseif (is_string($p)) $partes[] = $p;
        }
        $c = $partes ? implode(' ', $partes) : '[mídia]';
    }
    $c = (string)$c;
    $c = (string)preg_replace('#</?mensagem_do_paciente>#', '', $c);
    return trim($c);
}

function listar_conversas(int $desde, int $limite, bool $asc = false): array {
    $dir = BRIDGE_DIR_DATA . '/leads';
    if (!is_dir($dir)) return [];

    // telefone e nome a partir da agenda (o arquivo da conversa tem o nome sha1(telefone))
    $porHash = [];
    foreach (agenda_ler()['agendamentos'] as $a) {
        $tel = so_digitos((string)($a['telefone'] ?? ''));
        if ($tel === '') continue;
        $h = sha1($tel);
        $nome = trim((string)($a['nome'] ?? ''));
        if (!isset($porHash[$h]) || ($nome !== '' && strcmp((string)($a['criado_em'] ?? ''), (string)$porHash[$h]['criado_em']) >= 0)) {
            $porHash[$h] = ['telefone' => $tel, 'nome' => $nome, 'criado_em' => (string)($a['criado_em'] ?? '')];
        }
    }

    $arqs = [];
    foreach (glob($dir . '/*.json') ?: [] as $f) {
        $mt = (int)@filemtime($f);
        if ($mt < $desde) continue;
        $arqs[$f] = $mt;
    }
    if ($asc) asort($arqs); else arsort($arqs);
    $arqs = array_slice($arqs, 0, $limite, true);

    $saida = [];
    foreach ($arqs as $f => $mt) {
        $h = basename($f, '.json');
        if (!preg_match('/^[0-9a-f]{40}$/', $h)) continue;
        $st = json_decode((string)@file_get_contents($f), true);
        if (!is_array($st)) continue;
        $msgs = [];
        foreach ((is_array($st['messages'] ?? null) ? $st['messages'] : []) as $m) {
            $role = (string)($m['role'] ?? '');
            if ($role !== 'user' && $role !== 'assistant') continue;
            if ($role === 'assistant' && !empty($m['tool_calls']) && empty($m['content'])) continue;
            $t = texto_msg($m['content'] ?? '');
            if ($t === '') continue;
            $msgs[] = ['role' => $role, 'texto' => mb_substr($t, 0, 2000)];
        }
        $total = count($msgs);
        $msgs = array_slice($msgs, -MAX_MSGS_CONVERSA);
        $tel = so_digitos((string)($st['telefone'] ?? $st['fone'] ?? ''));
        if ($tel !== '' && sha1($tel) !== $h) $tel = '';
        $info = $porHash[$h] ?? null;
        $saida[] = [
            'hash' => $h,
            'atualizado_em' => date('c', $mt),
            'mtime' => $mt,
            'telefone' => $tel !== '' ? $tel : ($info['telefone'] ?? ''),
            'nome' => trim((string)($st['nome'] ?? '')) !== '' ? trim((string)$st['nome']) : ($info['nome'] ?? ''),
            'cidade' => (string)($st['cidade'] ?? ''),
            'handoff' => !empty($st['handoff']),
            'optout' => !empty($st['optout']),
            'total_msgs' => $total,
            'mensagens' => $msgs,
        ];
    }
    return $saida;
}

/* ------------------------------------------------------------------- rotas */
if (!defined('BRIDGE_SEM_ROTAS')) {
    $cfg = bridge_config();
    autenticar($cfg);

    $r = (string)($_GET['r'] ?? 'saude');
    $metodo = (string)($_SERVER['REQUEST_METHOD'] ?? 'GET');

    if ($r === 'saude' && $metodo === 'GET') {
        responder(200, [
            'ok' => true, 'versao' => BRIDGE_VERSAO, 'agora' => date('c'),
            'agenda_existe' => is_file(arq_agenda()),
            'escrita' => !empty($cfg['permitir_escrita']),
            'aviso_whatsapp' => !empty($cfg['permitir_aviso_whatsapp']),
            'valores' => VALORES,
        ]);
    }

    if ($r === 'agenda' && $metodo === 'GET') {
        $d = agenda_ler();
        responder(200, ['ok' => true, 'agendamentos' => array_values($d['agendamentos']),
            'bloqueios' => array_values($d['bloqueios']), 'valores' => VALORES]);
    }

    if ($r === 'conversas' && $metodo === 'GET') {
        $desde = max(0, (int)($_GET['desde'] ?? 0));
        $limite = min(500, max(1, (int)($_GET['limite'] ?? 200)));
        $asc = (string)($_GET['ordem'] ?? '') === 'asc';
        responder(200, ['ok' => true, 'conversas' => listar_conversas($desde, $limite, $asc)]);
    }

    if ($r === 'acao' && $metodo === 'POST') {
        if (empty($cfg['permitir_escrita'])) responder(403, ['ok' => false, 'erro' => 'escrita_desligada']);
        $bruto = (string)file_get_contents('php://input', false, null, 0, 65536);
        $in = json_decode($bruto, true);
        if (!is_array($in)) responder(400, ['ok' => false, 'erro' => 'json_invalido']);
        $res = executar_acao($in, $cfg);
        responder(!empty($res['ok']) ? 200 : 422, $res);
    }

    responder(404, ['ok' => false, 'erro' => 'rota_desconhecida']);
}
