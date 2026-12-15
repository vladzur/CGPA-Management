import { Test, TestingModule } from '@nestjs/testing';
import {
  BadGatewayException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PagosService } from './pagos.service';
import { PasarelasService } from './pasarelas/pasarelas.service';
import {
  ErrorPasarela,
  type PasarelaPago,
} from './pasarelas/pasarela-pago.interface';
import {
  createMockFirestore,
  createMockDocumentRef,
  createMockDocSnapshot,
  createMissingDocSnapshot,
  createMockTransaction,
  createQuerySnapshot,
} from '../__mocks__/firebase-admin.mock';

jest.mock('firebase-admin', () => ({
  firestore: jest.fn(),
}));

import * as admin from 'firebase-admin';

const TRANSACTION_ID = 'CGPA-PAY-2026-ABC123';

const DTO = {
  tipo_aporte: 'CUOTA_ANUAL' as const,
  monto: 10000,
  pagador_email: 'apoderado@ejemplo.cl',
  pagador_nombre: 'Juan Pérez',
};

function makePago(overrides: Record<string, any> = {}) {
  return {
    transaction_id: TRANSACTION_ID,
    proveedor: 'khipu',
    referencia_externa: 'abc123xyz456',
    asunto: 'CGPA - Cuota anual 2027',
    moneda: 'CLP',
    monto: 10000,
    pagador_email: 'apoderado@ejemplo.cl',
    pagador_nombre: 'Juan Pérez',
    tipo_aporte: 'CUOTA_ANUAL',
    periodo: 2027,
    estado: 'PENDIENTE',
    url_pago: 'https://khipu.com/payment/info/abc123xyz456',
    creado_en: new Date(),
    actualizado_en: new Date(),
    ...overrides,
  };
}

function makeVerificado(overrides: Record<string, any> = {}) {
  return {
    transactionId: TRANSACTION_ID,
    monto: 10000,
    moneda: 'CLP',
    estado: 'PAGADO',
    estadoDetalle: 'normal',
    referenciaExterna: 'abc123xyz456',
    banco: 'Banco Estado',
    ...overrides,
  };
}

describe('PagosService', () => {
  let service: PagosService;
  let mockFirestore: ReturnType<typeof createMockFirestore>;
  let pasarela: jest.Mocked<PasarelaPago>;
  let mockPasarelas: { obtener: jest.Mock };

  beforeEach(async () => {
    mockFirestore = createMockFirestore();
    (admin.firestore as any).FieldValue = {
      serverTimestamp: jest.fn(() => 'SERVER_TS'),
    };
    (admin.firestore as jest.Mock).mockReturnValue(mockFirestore);

    pasarela = {
      id: 'khipu',
      nombre: 'Khipu',
      crearCobro: jest.fn(),
      extraerReferenciaNotificacion: jest.fn(),
      verificarPago: jest.fn(),
    };
    mockPasarelas = { obtener: jest.fn().mockReturnValue(pasarela) };

    process.env.CLIENT_BASE_URL = 'https://app.cgpa.test';
    process.env.PUBLIC_API_URL = 'https://api.cgpa.test/api';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PagosService,
        { provide: PasarelasService, useValue: mockPasarelas },
      ],
    }).compile();

    service = module.get<PagosService>(PagosService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    delete process.env.CLIENT_BASE_URL;
    delete process.env.PUBLIC_API_URL;
    delete process.env.VERIFICATION_BASE_URL;
    delete process.env.PAGO_TTL_DIAS;
    delete process.env.PAGOS_COLECCION;
    delete process.env.PAGOS_ERRORES_COLECCION;
  });

  function setupDocRef(id = TRANSACTION_ID) {
    const docRef = createMockDocumentRef(id);
    const collection: any = { doc: jest.fn().mockReturnValue(docRef) };
    const errorRef: any = {
      add: jest.fn().mockResolvedValue({ id: 'error-1' }),
    };

    mockFirestore.collection.mockImplementation((name: string) =>
      name.startsWith('pagos_errores') ? errorRef : collection,
    );

    return { collection, docRef, errorRef };
  }

  function setupTransaction(snapshot: any) {
    const transaction = createMockTransaction();
    transaction.get.mockResolvedValue(snapshot);
    mockFirestore.runTransaction.mockImplementation((fn: any) =>
      fn(transaction),
    );
    return transaction;
  }

  // ─── Colección configurable ────────────────────────────────────────────────

  describe('collection configuration', () => {
    function setupCrearPago() {
      setupDocRef().docRef.set.mockResolvedValue(undefined as any);
      pasarela.crearCobro.mockResolvedValue({
        referenciaExterna: 'p1',
        urlPago: 'https://khipu.test/pay/p1',
      });
    }

    it('should use the default collection when PAGOS_COLECCION is not set', async () => {
      setupCrearPago();

      await service.crearPago('khipu', DTO);

      expect(mockFirestore.collection).toHaveBeenCalledWith('pagos');
    });

    it('should honour a sandbox collection configured through the environment', async () => {
      process.env.PAGOS_COLECCION = 'pagos_sandbox';
      setupCrearPago();

      await service.crearPago('khipu', DTO);

      expect(mockFirestore.collection).toHaveBeenCalledWith('pagos_sandbox');
    });

    it('should fall back to the default collection when the name is invalid', async () => {
      process.env.PAGOS_COLECCION = 'pagos/subcoleccion';
      setupCrearPago();

      await service.crearPago('khipu', DTO);

      expect(mockFirestore.collection).toHaveBeenCalledWith('pagos');
    });

    it('should use the configured collection when listing payments', async () => {
      process.env.PAGOS_COLECCION = 'pagos_sandbox';
      mockFirestore.collection.mockReturnValue({
        orderBy: jest.fn().mockReturnValue({
          limit: jest.fn().mockReturnValue({
            get: jest.fn().mockResolvedValue(createQuerySnapshot([])),
          }),
        }),
      } as any);

      await service.listarPagos();

      expect(mockFirestore.collection).toHaveBeenCalledWith('pagos_sandbox');
    });
  });

  // ─── crearPago ─────────────────────────────────────────────────────────────

  describe('crearPago', () => {
    it('should delegate to the requested gateway and persist a pending payment', async () => {
      const { docRef } = setupDocRef();
      docRef.set.mockResolvedValue(undefined as any);
      pasarela.crearCobro.mockResolvedValue({
        referenciaExterna: 'abc123xyz456',
        urlPago: 'https://khipu.com/payment/info/abc123xyz456',
      });

      const resultado = await service.crearPago('khipu', DTO);

      expect(mockPasarelas.obtener).toHaveBeenCalledWith('khipu');
      expect(resultado.transaction_id).toMatch(/^CGPA-PAY-\d{4}-[A-F0-9]{16}$/);
      expect(resultado).toMatchObject({
        proveedor: 'khipu',
        payment_url: 'https://khipu.com/payment/info/abc123xyz456',
        referencia_externa: 'abc123xyz456',
      });

      expect(docRef.set).toHaveBeenCalledWith(
        expect.objectContaining({
          transaction_id: resultado.transaction_id,
          proveedor: 'khipu',
          referencia_externa: 'abc123xyz456',
          estado: 'PENDIENTE',
          moneda: 'CLP',
          monto: 10000,
          pagador_email: 'apoderado@ejemplo.cl',
          tipo_aporte: 'CUOTA_ANUAL',
          periodo: 2027,
        }),
      );
    });

    it('should derive the donation subject and skip the annual fee fields', async () => {
      const { docRef } = setupDocRef();
      docRef.set.mockResolvedValue(undefined as any);
      pasarela.crearCobro.mockResolvedValue({
        referenciaExterna: 'donacion-1',
        urlPago: 'https://khipu.test/pay/donacion-1',
      });

      await service.crearPago('khipu', {
        ...DTO,
        tipo_aporte: 'DONACION',
      });

      expect(pasarela.crearCobro.mock.calls[0][0].asunto).toBe(
        'CGPA - Donación voluntaria',
      );

      const persistido = docRef.set.mock.calls[0][0];
      expect(persistido).toMatchObject({
        tipo_aporte: 'DONACION',
        monto: 10000,
      });
      expect(persistido).not.toHaveProperty('periodo');
      expect(persistido).not.toHaveProperty('estudiante');
    });

    it('should persist the optional student only for the annual fee', async () => {
      const { docRef } = setupDocRef();
      docRef.set.mockResolvedValue(undefined as any);
      pasarela.crearCobro.mockResolvedValue({
        referenciaExterna: 'cuota-1',
        urlPago: 'https://khipu.test/pay/cuota-1',
      });

      await service.crearPago('khipu', {
        ...DTO,
        estudiante: '3° Básico A — Martina Pérez',
      });

      expect(docRef.set).toHaveBeenCalledWith(
        expect.objectContaining({
          tipo_aporte: 'CUOTA_ANUAL',
          periodo: 2027,
          estudiante: '3° Básico A — Martina Pérez',
        }),
      );
    });

    it('should build the gateway request with server-generated references', async () => {
      setupDocRef().docRef.set.mockResolvedValue(undefined as any);
      pasarela.crearCobro.mockResolvedValue({
        referenciaExterna: 'abc123xyz456',
        urlPago: 'https://khipu.com/payment/info/abc123xyz456',
      });

      const resultado = await service.crearPago('khipu', DTO);
      const solicitud = pasarela.crearCobro.mock.calls[0][0];

      expect(solicitud).toMatchObject({
        transactionId: resultado.transaction_id,
        asunto: 'CGPA - Cuota anual 2027',
        monto: 10000,
        pagadorEmail: 'apoderado@ejemplo.cl',
        pagadorNombre: 'Juan Pérez',
        urlNotificacion: 'https://api.cgpa.test/api/pagos/khipu/webhook',
      });
      expect(solicitud.urlRetorno).toBe(
        `https://app.cgpa.test/pagar/confirmacion?transaction_id=${resultado.transaction_id}`,
      );
      expect(solicitud.urlCancelacion).toBe(
        `https://app.cgpa.test/pagar/cancelado?transaction_id=${resultado.transaction_id}`,
      );
      expect(new Date(solicitud.expiraEn).getTime()).toBeGreaterThan(
        Date.now(),
      );
    });

    it('should derive the notification url from the public site when no api url is set', async () => {
      delete process.env.PUBLIC_API_URL;
      process.env.VERIFICATION_BASE_URL = 'https://cgpagrahambell.cl';
      setupDocRef().docRef.set.mockResolvedValue(undefined as any);
      pasarela.crearCobro.mockResolvedValue({
        referenciaExterna: 'p1',
        urlPago: 'https://khipu.test/pay/p1',
      });

      await service.crearPago('khipu', DTO);

      expect(pasarela.crearCobro.mock.calls[0][0].urlNotificacion).toBe(
        'https://cgpagrahambell.cl/api/pagos/khipu/webhook',
      );
    });

    it('should fall back to localhost when no public url is configured', async () => {
      delete process.env.PUBLIC_API_URL;
      setupDocRef().docRef.set.mockResolvedValue(undefined as any);
      pasarela.crearCobro.mockResolvedValue({
        referenciaExterna: 'p1',
        urlPago: 'https://khipu.test/pay/p1',
      });

      await service.crearPago('khipu', DTO);

      expect(pasarela.crearCobro.mock.calls[0][0].urlNotificacion).toBe(
        'http://localhost:3000/api/pagos/khipu/webhook',
      );
    });

    it('should honour PAGO_TTL_DIAS when configured', async () => {
      process.env.PAGO_TTL_DIAS = '1';
      setupDocRef().docRef.set.mockResolvedValue(undefined as any);
      pasarela.crearCobro.mockResolvedValue({
        referenciaExterna: 'p1',
        urlPago: 'https://khipu.test/pay/p1',
      });

      await service.crearPago('khipu', DTO);

      const expires = new Date(
        pasarela.crearCobro.mock.calls[0][0].expiraEn,
      ).getTime();
      const unDia = 24 * 60 * 60 * 1000;

      expect(expires).toBeGreaterThan(Date.now() + unDia - 60_000);
      expect(expires).toBeLessThan(Date.now() + unDia + 60_000);
    });

    it('should propagate a gateway failure and record it', async () => {
      const { docRef, errorRef } = setupDocRef();
      pasarela.crearCobro.mockRejectedValue(new BadGatewayException('caído'));

      await expect(service.crearPago('khipu', DTO)).rejects.toThrow(
        BadGatewayException,
      );
      expect(docRef.set).not.toHaveBeenCalled();
      expect(errorRef.add).toHaveBeenCalledWith(
        expect.objectContaining({
          proveedor: 'khipu',
          operacion: 'CREAR_COBRO',
          origen: 'API',
          transaction_id: expect.stringMatching(/^CGPA-PAY-\d{4}-/),
          http_status: null,
          codigo: 'DESCONOCIDO',
          mensaje: 'caído',
        }),
      );
    });

    it('should record the provider status and code', async () => {
      const { docRef, errorRef } = setupDocRef();
      pasarela.crearCobro.mockRejectedValue(
        new ErrorPasarela({
          proveedor: 'khipu',
          operacion: 'CREAR_COBRO',
          status: 403,
          codigo: 'HTTP_403',
          mensaje: 'Khipu respondió HTTP 403 sin detalle',
        }),
      );

      await expect(service.crearPago('khipu', DTO)).rejects.toThrow('HTTP 403');
      expect(docRef.set).not.toHaveBeenCalled();
      expect(errorRef.add).toHaveBeenCalledWith(
        expect.objectContaining({
          http_status: 403,
          codigo: 'HTTP_403',
          mensaje: 'Khipu respondió HTTP 403 sin detalle',
        }),
      );
    });

    it('should not record a configuration error', async () => {
      const { errorRef } = setupDocRef();
      pasarela.crearCobro.mockRejectedValue(
        new ServiceUnavailableException('sin configurar'),
      );

      await expect(service.crearPago('khipu', DTO)).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(errorRef.add).not.toHaveBeenCalled();
    });

    it('should honour a custom errors collection', async () => {
      process.env.PAGOS_ERRORES_COLECCION = 'pagos_errores_sandbox';
      const { errorRef } = setupDocRef();
      pasarela.crearCobro.mockRejectedValue(new BadGatewayException('caído'));

      await expect(service.crearPago('khipu', DTO)).rejects.toThrow(
        BadGatewayException,
      );

      expect(mockFirestore.collection).toHaveBeenCalledWith(
        'pagos_errores_sandbox',
      );
      expect(errorRef.add).toHaveBeenCalled();
    });
  });

  // ─── procesarNotificacion ──────────────────────────────────────────────────

  describe('procesarNotificacion', () => {
    it('should verify with the gateway and mark the payment as paid', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago()),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token-seguro');
      pasarela.verificarPago.mockResolvedValue(makeVerificado());

      const resultado = await service.procesarNotificacion('khipu', {
        notification_token: 'token-seguro',
      });

      expect(pasarela.verificarPago).toHaveBeenCalledWith('token-seguro');
      expect(resultado).toEqual({
        actualizado: true,
        estado: 'PAGADO',
        transactionId: TRANSACTION_ID,
      });

      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios).toMatchObject({
        estado: 'PAGADO',
        estado_detalle: 'normal',
        banco: 'Banco Estado',
        token_notificacion: 'token-seguro',
        pagado_en: expect.any(Date),
      });
    });

    it('should ignore a notification without a reference', async () => {
      pasarela.extraerReferenciaNotificacion.mockReturnValue(null);

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: false,
        estado: null,
        transactionId: null,
      });
      expect(pasarela.verificarPago).not.toHaveBeenCalled();
      expect(mockFirestore.runTransaction).not.toHaveBeenCalled();
    });

    it('should ignore a notification the gateway cannot identify', async () => {
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token-seguro');
      pasarela.verificarPago.mockResolvedValue(null);

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: false,
        estado: null,
        transactionId: null,
      });
      expect(mockFirestore.runTransaction).not.toHaveBeenCalled();
    });

    it('should record a verification error and fail the webhook', async () => {
      const { errorRef } = setupDocRef();
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token-seguro');
      pasarela.verificarPago.mockRejectedValue(
        new ErrorPasarela({
          proveedor: 'khipu',
          operacion: 'VERIFICAR_PAGO',
          status: 500,
          codigo: 'HTTP_500',
          mensaje: 'Khipu respondió HTTP 500',
        }),
      );

      await expect(service.procesarNotificacion('khipu', {})).rejects.toThrow(
        'HTTP 500',
      );

      expect(errorRef.add).toHaveBeenCalledWith(
        expect.objectContaining({
          proveedor: 'khipu',
          operacion: 'VERIFICAR_PAGO',
          origen: 'WEBHOOK',
          referencia_externa: 'token-seguro',
          http_status: 500,
          codigo: 'HTTP_500',
        }),
      );
    });

    it('should be idempotent when the payment is already paid', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago({ estado: 'PAGADO' })),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(makeVerificado());

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: false,
        estado: 'PAGADO',
        transactionId: TRANSACTION_ID,
      });
      expect(transaction.update).not.toHaveBeenCalled();
    });

    it('should not regress a paid payment with a late verifying notice', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago({ estado: 'PAGADO' })),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({ estado: 'PENDIENTE' }),
      );

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado.actualizado).toBe(false);
      expect(transaction.update).not.toHaveBeenCalled();
    });

    it('should preserve a previously stored payment date', async () => {
      const pagadoEn = new Date('2026-01-01T12:00:00Z');
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({ estado: 'PENDIENTE', pagado_en: pagadoEn }),
        ),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({ pagadoEn: new Date('2026-02-02T00:00:00Z') }),
      );

      await service.procesarNotificacion('khipu', {});

      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios.pagado_en).toBe(pagadoEn);
    });

    it('should use the gateway payment date when the record has none', async () => {
      const pagadoEn = new Date('2026-02-02T00:00:00Z');
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago()),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(makeVerificado({ pagadoEn }));

      await service.procesarNotificacion('khipu', {});

      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios.pagado_en).toBe(pagadoEn);
    });

    it('should persist the receipt when confirming a payment', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago()),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({
          reciboUrl: 'https://khipu.test/receipt/abc123xyz456',
        }),
      );

      await service.procesarNotificacion('khipu', {});

      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios).toMatchObject({
        estado: 'PAGADO',
        recibo_url: 'https://khipu.test/receipt/abc123xyz456',
      });
    });

    it('should backfill the receipt on an already paid payment', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({ estado: 'PAGADO', pagado_en: new Date() }),
        ),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({
          reciboUrl: 'https://khipu.test/receipt/abc123xyz456',
        }),
      );

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: true,
        estado: 'PAGADO',
        transactionId: TRANSACTION_ID,
      });
      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios).toEqual({
        actualizado_en: expect.any(Date),
        recibo_url: 'https://khipu.test/receipt/abc123xyz456',
      });
    });

    it('should not rewrite an unchanged receipt on a paid payment', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({
            estado: 'PAGADO',
            recibo_url: 'https://khipu.test/receipt/abc123xyz456',
          }),
        ),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({
          reciboUrl: 'https://khipu.test/receipt/abc123xyz456',
        }),
      );

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: false,
        estado: 'PAGADO',
        transactionId: TRANSACTION_ID,
      });
      expect(transaction.update).not.toHaveBeenCalled();
    });

    it('should keep a stored receipt when the gateway omits it', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({
            estado: 'PAGADO',
            recibo_url: 'https://khipu.test/receipt/abc123xyz456',
          }),
        ),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(makeVerificado());

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado.actualizado).toBe(false);
      expect(transaction.update).not.toHaveBeenCalled();
    });

    it('should update the receipt when it changes on a paid payment', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({
            estado: 'PAGADO',
            recibo_url: 'https://khipu.test/receipt/old',
          }),
        ),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({
          reciboUrl: 'https://khipu.test/receipt/new',
        }),
      );

      await service.procesarNotificacion('khipu', {});

      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios.recibo_url).toBe('https://khipu.test/receipt/new');
      expect(cambios).not.toHaveProperty('estado');
    });

    it('should ignore an invalid receipt url from the gateway', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago()),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({ reciboUrl: 'http://khipu.test/receipt/abc' }),
      );

      await service.procesarNotificacion('khipu', {});

      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios).not.toHaveProperty('recibo_url');
    });

    it('should ignore a notification whose amount does not match', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago()),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(makeVerificado({ monto: 1000 }));

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: false,
        estado: 'PENDIENTE',
        transactionId: TRANSACTION_ID,
      });
      expect(transaction.update).not.toHaveBeenCalled();
    });

    it('should ignore a notification whose currency does not match', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago()),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({ moneda: 'USD' }),
      );

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado.actualizado).toBe(false);
      expect(transaction.update).not.toHaveBeenCalled();
    });

    it('should ignore a notification from another gateway', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago({ proveedor: 'khipu' })),
      );
      pasarela.id = 'webpay' as never;
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(makeVerificado());

      const resultado = await service.procesarNotificacion('webpay', {});

      expect(resultado).toEqual({
        actualizado: false,
        estado: 'PENDIENTE',
        transactionId: TRANSACTION_ID,
      });
      expect(transaction.update).not.toHaveBeenCalled();
    });

    it('should ignore a notification for an unknown payment', async () => {
      setupDocRef();
      const transaction = setupTransaction(createMissingDocSnapshot());
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(makeVerificado());

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: false,
        estado: null,
        transactionId: TRANSACTION_ID,
      });
      expect(transaction.update).not.toHaveBeenCalled();
    });

    it('should mark a cancelled payment', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago()),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({ estado: 'CANCELADO', banco: undefined }),
      );

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: true,
        estado: 'CANCELADO',
        transactionId: TRANSACTION_ID,
      });

      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios).toMatchObject({ estado: 'CANCELADO', pagado_en: null });
      expect(cambios).not.toHaveProperty('banco');
    });

    it('should mark a failed payment', async () => {
      setupDocRef();
      setupTransaction(createMockDocSnapshot(TRANSACTION_ID, makePago()));
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({ estado: 'FALLIDO' }),
      );

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: true,
        estado: 'FALLIDO',
        transactionId: TRANSACTION_ID,
      });
    });

    it('should keep the payment pending while the gateway is verifying', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago()),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({ estado: 'PENDIENTE', banco: undefined }),
      );

      const resultado = await service.procesarNotificacion('khipu', {});

      expect(resultado).toEqual({
        actualizado: true,
        estado: 'PENDIENTE',
        transactionId: TRANSACTION_ID,
      });
      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios).not.toHaveProperty('banco');
    });

    it('should keep the current reference when the gateway does not report one', async () => {
      setupDocRef();
      const transaction = setupTransaction(
        createMockDocSnapshot(TRANSACTION_ID, makePago()),
      );
      pasarela.extraerReferenciaNotificacion.mockReturnValue('token');
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({ referenciaExterna: undefined }),
      );

      await service.procesarNotificacion('khipu', {});

      const [, cambios] = transaction.update.mock.calls[0];
      expect(cambios).not.toHaveProperty('referencia_externa');
    });
  });

  // ─── consultarPago ─────────────────────────────────────────────────────────

  describe('consultarPago', () => {
    it('should throw when the payment does not exist', async () => {
      const { docRef } = setupDocRef();
      docRef.get.mockResolvedValue(createMissingDocSnapshot());

      await expect(service.consultarPago('desconocido')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should return only public fields', async () => {
      const { docRef } = setupDocRef();
      docRef.get.mockResolvedValue(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({
            token_notificacion: 'token-seguro',
            recibo_url: 'https://khipu.test/receipt/pending',
          }),
        ),
      );

      const pago = await service.consultarPago(TRANSACTION_ID);

      expect(pago).not.toHaveProperty('token_notificacion');
      expect(pago).not.toHaveProperty('pagador_email');
      expect(pago).not.toHaveProperty('recibo_url');
      expect(pago).toMatchObject({
        transaction_id: TRANSACTION_ID,
        proveedor: 'khipu',
        tipo_aporte: 'CUOTA_ANUAL',
        estado: 'PENDIENTE',
        monto: 10000,
      });
    });

    it('should reconcile a pending payment with the stored external reference', async () => {
      const { docRef } = setupDocRef();
      docRef.get
        .mockResolvedValueOnce(
          createMockDocSnapshot(TRANSACTION_ID, makePago()),
        )
        .mockResolvedValueOnce(
          createMockDocSnapshot(
            TRANSACTION_ID,
            makePago({ estado: 'PAGADO', pagado_en: new Date() }),
          ),
        );
      pasarela.verificarPago.mockResolvedValue(makeVerificado());
      const actualizar = jest.spyOn<any, any>(
        service as any,
        'aplicarVerificacion',
      );

      const pago = await service.consultarPago(TRANSACTION_ID);

      expect(pasarela.verificarPago).toHaveBeenCalledWith('abc123xyz456');
      expect(actualizar).toHaveBeenCalledWith(
        'khipu',
        expect.objectContaining({ estado: 'PAGADO' }),
        'abc123xyz456',
      );
      expect(pago.estado).toBe('PAGADO');
    });

    it('should backfill the receipt on a paid payment without one', async () => {
      const { docRef } = setupDocRef();
      docRef.get
        .mockResolvedValueOnce(
          createMockDocSnapshot(
            TRANSACTION_ID,
            makePago({ estado: 'PAGADO', pagado_en: new Date() }),
          ),
        )
        .mockResolvedValueOnce(
          createMockDocSnapshot(
            TRANSACTION_ID,
            makePago({
              estado: 'PAGADO',
              pagado_en: new Date(),
              recibo_url: 'https://khipu.test/receipt/abc123xyz456',
            }),
          ),
        );
      pasarela.verificarPago.mockResolvedValue(
        makeVerificado({
          reciboUrl: 'https://khipu.test/receipt/abc123xyz456',
        }),
      );

      const pago = await service.consultarPago(TRANSACTION_ID);

      expect(pasarela.verificarPago).toHaveBeenCalledWith('abc123xyz456');
      expect(pago).toMatchObject({
        estado: 'PAGADO',
        recibo_url: 'https://khipu.test/receipt/abc123xyz456',
      });
    });

    it('should not query the gateway when a paid payment already has a receipt', async () => {
      const { docRef } = setupDocRef();
      docRef.get.mockResolvedValue(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({
            estado: 'PAGADO',
            recibo_url: 'https://khipu.test/receipt/abc123xyz456',
          }),
        ),
      );

      const pago = await service.consultarPago(TRANSACTION_ID);

      expect(pasarela.verificarPago).not.toHaveBeenCalled();
      expect(pago.recibo_url).toBe('https://khipu.test/receipt/abc123xyz456');
    });

    it('should keep a paid payment when the receipt backfill fails', async () => {
      const { docRef, errorRef } = setupDocRef();
      docRef.get.mockResolvedValue(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({ estado: 'PAGADO', pagado_en: new Date() }),
        ),
      );
      pasarela.verificarPago.mockRejectedValue(
        new BadGatewayException('sin conexión'),
      );

      const pago = await service.consultarPago(TRANSACTION_ID);

      expect(pago.estado).toBe('PAGADO');
      expect(pago).not.toHaveProperty('recibo_url');
      expect(errorRef.add).toHaveBeenCalledWith(
        expect.objectContaining({
          operacion: 'VERIFICAR_PAGO',
          origen: 'CONSULTA_ESTADO',
        }),
      );
    });

    it('should fall back to the notification token for legacy payments', async () => {
      const { docRef } = setupDocRef();
      docRef.get
        .mockResolvedValueOnce(
          createMockDocSnapshot(
            TRANSACTION_ID,
            makePago({
              referencia_externa: undefined,
              token_notificacion: 'token-seguro',
            }),
          ),
        )
        .mockResolvedValueOnce(
          createMockDocSnapshot(
            TRANSACTION_ID,
            makePago({ estado: 'PAGADO', pagado_en: new Date() }),
          ),
        );
      pasarela.verificarPago.mockResolvedValue(makeVerificado());

      await service.consultarPago(TRANSACTION_ID);

      expect(pasarela.verificarPago).toHaveBeenCalledWith('token-seguro');
    });

    it('should keep the local state and record the reconciliation error', async () => {
      const { docRef, errorRef } = setupDocRef();
      docRef.get.mockResolvedValue(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({ token_notificacion: 'token-seguro' }),
        ),
      );
      pasarela.verificarPago.mockRejectedValue(
        new BadGatewayException('sin conexión'),
      );

      const pago = await service.consultarPago(TRANSACTION_ID);

      expect(pago.estado).toBe('PENDIENTE');
      expect(errorRef.add).toHaveBeenCalledWith(
        expect.objectContaining({
          operacion: 'VERIFICAR_PAGO',
          origen: 'CONSULTA_ESTADO',
          transaction_id: TRANSACTION_ID,
          referencia_externa: 'abc123xyz456',
          codigo: 'DESCONOCIDO',
          mensaje: 'sin conexión',
        }),
      );
    });

    it('should keep the local state when the gateway returns nothing', async () => {
      const { docRef } = setupDocRef();
      docRef.get.mockResolvedValue(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({ token_notificacion: 'token-seguro' }),
        ),
      );
      pasarela.verificarPago.mockResolvedValue(null);
      const actualizar = jest.spyOn<any, any>(
        service as any,
        'aplicarVerificacion',
      );

      const pago = await service.consultarPago(TRANSACTION_ID);

      expect(actualizar).not.toHaveBeenCalled();
      expect(pago.estado).toBe('PENDIENTE');
    });

    it('should not reconcile when there is no verifiable reference', async () => {
      const { docRef } = setupDocRef();
      docRef.get.mockResolvedValue(
        createMockDocSnapshot(
          TRANSACTION_ID,
          makePago({ referencia_externa: undefined }),
        ),
      );

      await service.consultarPago(TRANSACTION_ID);

      expect(pasarela.verificarPago).not.toHaveBeenCalled();
    });
  });

  // ─── listarPagos ───────────────────────────────────────────────────────────

  describe('listarPagos', () => {
    it('should return the latest payments without notification tokens', async () => {
      const querySnapshot = createQuerySnapshot([
        {
          id: TRANSACTION_ID,
          data: makePago({ token_notificacion: 'token-seguro' }),
        },
      ]);
      const fakeQuery = { get: jest.fn().mockResolvedValue(querySnapshot) };
      const limitedQuery = { limit: jest.fn().mockReturnValue(fakeQuery) };
      const orderedQuery = {
        orderBy: jest.fn().mockReturnValue(limitedQuery),
      };
      mockFirestore.collection.mockReturnValue(orderedQuery as any);

      const pagos = await service.listarPagos();

      expect(pagos).toHaveLength(1);
      expect(pagos[0].id).toBe(TRANSACTION_ID);
      expect(pagos[0]).not.toHaveProperty('token_notificacion');
      expect(orderedQuery.orderBy).toHaveBeenCalledWith('creado_en', 'desc');
      expect(limitedQuery.limit).toHaveBeenCalledWith(200);
    });
  });

  // ─── listarErroresPago ─────────────────────────────────────────────────────

  describe('listarErroresPago', () => {
    it('should return the latest provider errors', async () => {
      const querySnapshot = createQuerySnapshot([
        {
          id: 'error-1',
          data: {
            proveedor: 'khipu',
            operacion: 'CREAR_COBRO',
            origen: 'API',
            http_status: 403,
            codigo: 'HTTP_403',
            mensaje: 'Khipu respondió HTTP 403',
            creado_en: new Date(),
          },
        },
      ]);
      const fakeQuery = { get: jest.fn().mockResolvedValue(querySnapshot) };
      const limitedQuery = { limit: jest.fn().mockReturnValue(fakeQuery) };
      const orderedQuery = {
        orderBy: jest.fn().mockReturnValue(limitedQuery),
      };
      mockFirestore.collection.mockReturnValue(orderedQuery as any);

      const errores = await service.listarErroresPago();

      expect(errores).toHaveLength(1);
      expect(errores[0].id).toBe('error-1');
      expect(mockFirestore.collection).toHaveBeenCalledWith('pagos_errores');
      expect(orderedQuery.orderBy).toHaveBeenCalledWith('creado_en', 'desc');
      expect(limitedQuery.limit).toHaveBeenCalledWith(100);
    });
  });
});
