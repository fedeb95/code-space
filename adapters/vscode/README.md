# Code Space 3D

Estensione per VS Code che mostra il codice Java come uno spazio 3D navigabile: ogni componente è una forma astratta, i legami tra componenti sono archi colorati, e più repository convivono nella stessa vista.

![Vista di una classe aperta con i suoi metodi e i legami verso un altro repository](media/screenshot.png)

## Cosa vedi

| Elemento | Significato |
|---|---|
| Involucro a rete con nome | repository o package aperto |
| Dodecaedro | package chiuso |
| Cubo / ottaedro / tetraedro / cilindro / toro | classe / interfaccia / enum / record / annotazione |
| Sfera piccola | metodo (visibile quando apri la sua classe) |
| Spigoli bianchi | il nodo si può aprire |
| Colore del nodo | repository di appartenenza |
| Arco grigio / arancio / viola / verde acqua | usa / estende / implementa / chiama |
| Spessore dell'arco | quanti riferimenti contiene |
| Particelle che scorrono | legame tra repository diversi (o legame della selezione) |

I legami sono **aggregati al livello che stai guardando**: se un package è chiuso, tutti i riferimenti delle sue classi diventano un unico arco più spesso. Apri il package e l'arco si divide nelle classi che lo compongono.

## Navigazione

| Azione | Effetto |
|---|---|
| Clic | seleziona: il resto sfuma, il pannello a destra elenca i legami in uscita e in entrata |
| Doppio clic | apre o chiude un contenitore; su un metodo apre il codice |
| Clic destro | sale di un livello (chiude il contenitore) |
| `/` | cerca per nome, nome qualificato o metodo; Invio vola al risultato |
| `I` o **Solo vicini** | nasconde tutto tranne la selezione e i suoi vicini |
| `Invio` | apre il codice della selezione |
| `Spazio` | apre o chiude la selezione |
| `Backspace` | livello su |
| `F` | vola sulla selezione |
| `Esc` | toglie selezione e isolamento |
| Percorso in alto | ogni livello è cliccabile per tornarci |

Quando sposti il cursore nell'editor, la vista apre i contenitori necessari e vola sul metodo o sulla classe in cui ti trovi (si disattiva con `codeSpace.followEditor`).

## Più repository

Sono repository:

- ogni cartella di un workspace multi-root;
- le sottocartelle (fino a 2 livelli) che contengono una cartella `.git`, se `codeSpace.detectNestedRepositories` è attivo;
- i percorsi elencati in `codeSpace.extraRepositories`, anche fuori dal workspace.

I tipi sono identificati dal **nome qualificato** (es. `com.acme.core.model.Order`), non dal file. Per questo un `import` da un altro repository diventa un legame anche quando quel repository arriva al progetto come jar compilato. Se lo stesso nome qualificato esiste in più repository, vince quello del repository che lo usa e viene segnalato nella console.

## Requisiti

VS Code 1.90 o successivo. Per le chiamate tra metodi serve **Language Support for Java by Red Hat**; senza, il resto funziona.

## Sviluppo

Questa estensione fa parte del monorepo Code Space: struttura, protocollo e build sono descritti nel README della radice. In breve, dalla radice:

```bash
npm install
npm run build             # viewer + estensione
npm run package:vscode    # crea dist/code-space-vscode-<versione>.vsix
```

Per provarla, apri `adapters/vscode` in VS Code e premi F5.

## Limiti noti

- Lo scanner riconosce i riferimenti per nome semplice tramite import, package e import con `*`. Non vede i riferimenti scritti con il nome qualificato completo nel corpo del codice, né i tipi usati solo tramite `var`.
- Le chiamate sono caricate per al massimo 60 metodi per classe.
- Solo Java, per ora. Gli altri linguaggi richiedono uno scanner dedicato o un adattatore basato sui simboli del language server.
