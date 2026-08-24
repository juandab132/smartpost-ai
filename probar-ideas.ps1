# ============================================================================
#  probar-ideas.ps1 — comprueba que las IDEAS las escribe la IA de verdad
#
#  Ponlo en la carpeta del microservicio (ai-backend) y ejecútalo con el
#  servicio levantado:   .\probar-ideas.ps1
#
#  Yo NO pude probar esto: este contenedor tiene bloqueado el acceso a
#  generativelanguage.googleapis.com, así que la llamada real a Gemini solo se
#  puede verificar desde tu máquina. Es el único punto sin verificar.
# ============================================================================

$ErrorActionPreference = 'Stop'
$url = 'http://localhost:8000/ideas'

# Si tienes AI_SHARED_SECRET en el .env, ponlo aquí para que no te dé 401.
$secreto = ''
$headers = @{ 'Content-Type' = 'application/json' }
if ($secreto) { $headers['x-ai-key'] = $secreto }

function Probar($titulo, $cuerpo) {
  Write-Host ''
  Write-Host "=== $titulo ===" -ForegroundColor Cyan
  $cuerpo | Set-Content -Encoding utf8 -NoNewline .\cuerpo-ideas.json
  $t = Measure-Command {
    $script:r = Invoke-RestMethod -Method Post -Uri $url -Headers $headers `
      -Body ([System.IO.File]::ReadAllBytes("$PWD\cuerpo-ideas.json"))
  }

  # ⚠️ ESTO es lo que hay que mirar. "plantillas" significa que Gemini y Groq
  # fallaron y lo que ves lo escribió una plantilla, no la IA. El motivo real
  # sale en la terminal del servicio, buscando "[brain] generateIdeas:".
  $color = if ($r.engine -eq 'plantillas') { 'Red' } else { 'Green' }
  Write-Host ("motor: {0}   ({1:n1} s)" -f $r.engine, $t.TotalSeconds) -ForegroundColor $color

  foreach ($i in $r.ideas) {
    Write-Host ("  [{0}] {1}" -f $i.type, $i.title)
    if ($i.note) { Write-Host ("       {0}" -f $i.note) -ForegroundColor DarkGray }
  }
}

# 1) Tanda variada: los tipos deben venir MEZCLADOS, no todos iguales.
Probar 'Variadas' '{"topic":"panaderia de masa madre en Medellin, vecinos del barrio","count":6}'

# 2) Un solo tipo: los 6 deben ser reels y empezar por un verbo de grabacion.
Probar 'Solo reels' '{"topic":"panaderia de masa madre en Medellin","type":"reel","count":6}'

# 3) Otro negocio distinto: las ideas deben cambiar de verdad, no repetir
#    plantilla con otra palabra metida dentro.
Probar 'Otro negocio' '{"topic":"taller de motos, clientes que llegan por Waze","type":"promo","count":5}'

Remove-Item .\cuerpo-ideas.json -ErrorAction SilentlyContinue

Write-Host ''
Write-Host 'Lo que tiene que cumplirse:' -ForegroundColor Yellow
Write-Host '  · motor = gemini (o groq). Si dice plantillas, la IA NO se uso.'
Write-Host '  · Cada idea empieza con un verbo: Graba, Publica, Explica, Anuncia...'
Write-Host '  · Ninguna lleva emojis, hashtags ni signos de admiracion.'
Write-Host '  · Son especificas del negocio: si valen para cualquier otro, el'
Write-Host '    prompt no esta funcionando.'
Write-Host '  · En "Solo reels" los 6 type deben decir reel.'
