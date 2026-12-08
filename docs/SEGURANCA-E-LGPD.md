# Segurança e proteção de dados — Sistema SI

Documento de referência (RESERVADO). Atualizado em 08/12/2026, depois do relatório de segurança da mesma data.

## 1. Dados tratados

| Dado | Onde fica | Quem acessa |
|---|---|---|
| Cadastro de alvos (nome, vulgo, filiação, documento, endereço, crimes, observações) | Banco (Supabase) | Usuários com sessão válida |
| Fotos, BOs/REDS, relatórios, anexos | Espaços privados de arquivos | Só por link temporário (30 min) emitido pela função `arquivos` após conferir a sessão |
| Assinatura facial (512 números por foto) — **dado biométrico** | Banco (`face_index`) | Usuários com sessão válida; apagada junto com a foto ou o alvo |
| Investigações, vínculos e organogramas | Banco | Administrador, gestor e analista |
| Usuários (nome, matrícula, unidade, e-mail, telefone) | Banco | Usuários com sessão; senha guardada só como hash bcrypt |
| Registros de acesso (auditoria, alterações, arquivos abertos, tentativas de login) | Banco | Administrador e gestor |
| Cópias de segurança diárias | Espaço privado `backups` (30 dias) | Só pelo painel do Supabase |

## 2. Base legal e enquadramento

- Atividade de **segurança pública e inteligência policial**: a LGPD (Lei 13.709/2018, art. 4º, III, "a" e "d") não se aplica diretamente a esse tratamento, que deve seguir legislação específica. O § 1º do mesmo artigo exige, porém, **medidas proporcionais ao interesse público**, respeito ao **devido processo legal** e aos **princípios gerais de proteção** e direitos do titular.
- Observar as normas internas da PMMG sobre o Sistema de Inteligência, classificação (Lei 12.527/2011, LAI) e difusão de conhecimento.
- **Pendente (responsável: chefe da seção):** registrar a autorização formal de uso da ferramenta e fazer o **Relatório de Impacto à Proteção de Dados (RIPD)**, principalmente pela busca facial.

## 3. Princípios aplicados no sistema

- **Necessidade:** só entram dados ligados à atividade; cadastros externos passam por conferência ("Recebidos") antes de entrar na base.
- **Segurança:** acesso individual, senha forte conferida no servidor, verificação em duas etapas obrigatória para administrador e gestor, sessão de no máximo 12 h que cai após 30 min sem uso, limite de tentativas por rede e desafio anti-robô.
- **Prevenção:** arquivos só por link temporário; exclusão só por administrador/gestor; lixeira com restauração; cópia diária.
- **Responsabilização:** auditoria com usuário da sessão e rede de origem; registro de toda inclusão, alteração e exclusão; alertas de tentativas de invasão, exclusões e downloads em massa.
- **Qualidade:** a busca facial devolve **candidatos para análise, nunca identificação**; confirmar sempre por reconhecimento formal ou perícia.

## 4. Retenção (definir e aprovar)

| Dado | Prazo sugerido |
|---|---|
| Alvo sem vínculo com investigação ativa | revisar a cada 2 anos |
| Assinaturas faciais | enquanto a foto existir |
| Lixeira | 90 dias (botão "Esvaziar itens com mais de 90 dias") |
| Auditoria e registro de alterações | 5 anos |
| Tentativas de login | 7 dias (apagadas automaticamente) |
| Rascunho do link externo no celular do policial | 3 dias (apagado automaticamente) |
| Cópias de segurança | 30 dias |

## 5. Rotina de segurança

- **Diária (automática):** cópia de segurança (GitHub Actions → função `backup`).
- **Semanal:** abrir **Auditoria → Segurança** e conferir os alertas; o Dependabot abre pedidos de atualização quando sair correção de segurança.
- **Mensal:** conferir usuários ativos e inativar quem saiu; conferir sessões abertas.
- **A cada troca de pessoal:** inativar o usuário no mesmo dia; redefinir a verificação em duas etapas se o celular mudar.

## 6. Contas que controlam tudo (responsabilidade do administrador)

GitHub, Vercel, Supabase e o e-mail ligado a elas: **verificação em duas etapas ativada, senha exclusiva**, sem compartilhar acesso. A chave de serviço do Supabase nunca vai para o código nem para o navegador.

## 7. Aparelhos

- Bloqueio de tela com senha/biometria em todo aparelho que acessa o sistema.
- Não salvar a senha do SI em navegador compartilhado.
- Dossiês e fichas baixados levam o nome de quem gerou; apagar do aparelho depois do uso.
- Não encaminhar cards de alvo por aplicativos de mensagem além do necessário.

## 8. Incidente

1. Suspeita de acesso indevido: **Usuários → Sessões** (encerrar as sessões da conta) e trocar a senha.
2. Conferir **Auditoria** e **Segurança** (alertas, lixeira, registro de alterações).
3. Item apagado indevidamente: **Lixeira → Restaurar**. Perda maior: restaurar da cópia diária (espaço `backups`).
4. Registrar o ocorrido e comunicar a chefia.
