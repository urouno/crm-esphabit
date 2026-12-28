# CRM Esphabit

CRM comercial multi-desarrollo para la constructora **Esphabit**, diseñado para escritorio y adaptado a celular, con sincronización directa a **Google Sheets**.

## Qué incluye (v2)
- **Multi-desarrollo y 100% personalizable:** arranca configurado para **Real del Alba** (Villagrán, Gto.) y desde **Ajustes** permite administrar desarrollos, equipo/jerarquías y catálogos (orígenes, créditos, motivos de pérdida y estatus de venta) sin tocar código.
- **Experiencia diferenciada por rol:**
  - **Asesor (Agenda funcional «Mi día»):** entra directo a sus seguimientos vencidos, citas de hoy y próximos contactos, carga prospectos, registra avances y puede **solicitar apoyo/trámite a su coordinador** en un clic.
  - **Coordinador («Cartera de mi equipo»):** ve la base centralizada de todos los asesores a su cargo, recibe la **bandeja de solicitudes de trámite** (precalificación, expediente, apartado, escrituración), reasigna dentro de su equipo y registra ventas.
  - **Gerencia / Dirección («Panel de dirección»):** supervisa el desempeño global por coordinador (con número de asesores, porcentajes de conversión y monto vendido), monitorea los **clientes importantes en proceso de cierre** y controla las ventas y escrituras.
- **Modo demostración:** listo para probar los 3 perfiles al instante sin exponer datos reales.

## Cómo conectar o actualizar `Code.gs` en Google Sheets
1. Abre tu hoja **`CRM_Esphabit_BD`**.
2. Entra a **Extensiones → Apps Script**.
3. Pega el contenido completo de [`apps-script/Code.gs`](./apps-script/Code.gs) y guarda.
4. Primera vez: **Implementar → Nueva implementación → Aplicación web** (*Ejecutar como: Yo* · *Quién tiene acceso: Cualquier persona*).
   Si ya lo tenías implementado: **Implementar → Gestionar implementaciones → ✏️ → Nueva versión → Implementar**.
5. Pega la URL en **Ajustes → Google Sheets y respaldos** e ingresa con tu PIN de la pestaña `Equipo`.
