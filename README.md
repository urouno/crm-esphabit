# CRM Esphabit

CRM comercial multi-desarrollo para la constructora **Esphabit**, diseñado para escritorio y adaptado a celular, con sincronización directa a **Google Sheets**.

## Qué incluye
- **Multi-desarrollo:** arranca configurado para **Real del Alba** (Villagrán, Gto.) y permite dar de alta más desarrollos, prototipos y precios desde **Ajustes**.
- **Tres perfiles con permisos claros:**
  - **Dirección / Admin:** ve todos los desarrollos, métricas con porcentajes, equipo, reparto por turno y configuración.
  - **Coordinador:** gestiona su célula de asesores, actualiza procesos importantes (Precalificado, En expediente, Apartado, Escriturado, Perdido) y registra ventas.
  - **Asesor:** carga nuevos prospectos y actualiza sus seguimientos y citas cotidianas.
- **Vistas principales:** Resumen (embudo con porcentajes), Prospectos (Tabla y Tablero), Agenda (vencidos, hoy y próximos 7 días), Ventas (apartados y escrituras) y Ajustes.
- **Modo demostración:** listo para probarse al abrir la página sin exponer datos reales.

## Cómo conectar tu base de datos de Google Sheets
1. Abre tu hoja de cálculo **`CRM_Esphabit_BD`** en Google Sheets.
2. Entra a **Extensiones → Apps Script**.
3. Copia el contenido de [`apps-script/Code.gs`](./apps-script/Code.gs), pégalo en el editor y guarda.
4. Haz clic en **Implementar → Nueva implementación → Aplicación web**:
   - **Ejecutar como:** Yo
   - **Quién tiene acceso:** Cualquier persona *(el acceso real se valida con el PIN de cada miembro en la pestaña `Equipo`)*.
5. Copia la URL generada y pégala en el CRM dentro de **Ajustes → Google Sheets y respaldos**, junto con tu PIN.
